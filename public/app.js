import {
  FILTERS, PRESETS, GENRES, THEMES, FREE_PROVIDERS, TV_JUNK, defaultValues, buildParams, keepMovie, matchParams, compareBy, convertGenres,
} from './filters.js';
import { subscriptionGroups, auditSubscriptions } from './audit.js';
import { yearInReview, journalMonths, filmography, watchYear } from './stats.js';
import { frenchTheatrical, mediaWindows, endAt, parseRuntime, toIcs, CARDS, cardAccepts, sortByCard, TONIGHT, tonightParams, tonightOrder, tonightFits, toIcsMany, bingePlan, FESTIVALS, festivalParams, festivalSchedule, anniversaries, pickKeywords, similarMix } from './cinema.js';
import {
  ME, weightOf, hasSignal, seedsOf, seenByAny, blend, explain, rewatch, rewatchLabel, compatibility, quickScorer,
  starsPatch, thumbPatch, learn, tasteSummary, diversify, exploreGenres, topGenres, nextToRate,
} from './taste.js';
import { isDue, isStale, nextEpisode, tickEpisode, allAired, whenText, resumeLink, mergeSessions, gapBefore, fillBefore, foldAlerts } from './watching.js';
import { ofTheDay, servicesOf, missingServices, nextInSaga, calendarOf, tonightOnTv, LIVE, LIVE_NAMES } from './home.js';
import { sortItems, SORT_LABELS } from './sorting.js';
import './spatial.js';

// ─── Utilitaires ─────────────────────────────────────────────────────────────

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s = '') => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const img = (p, size = 'w342') => (p ? `https://image.tmdb.org/t/p/${size}${p}` : '');
const logoSrc = (p) => p.logo_url || img(p.logo_path, 'w92');
const year = (d) => (d ? d.slice(0, 4) : '');
const runtime = (m) => (m ? `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}` : '');
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const day = (iso) => new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
const icon = (name, cls = '') => `<svg class="i i-${name}${cls ? ` ${cls}` : ''}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const initials = (name = '') => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
const note = (v) => (v || 0).toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const plural = (n, one, many = `${one}s`) => `${n.toLocaleString('fr-FR')} ${n > 1 ? many : one}`;
// « Netflix Standard with Ads » → « Netflix ».
const cleanName = (n) => n.replace(/\s+(standard\s+)?with ads$/i, '');
const skeletons = (n = 12) => Array.from({ length: n }, (_, i) => `<div class="sk-card" style="--i:${i}"><div class="sk sk-poster"></div><div class="sk sk-line"></div><div class="sk sk-line short"></div></div>`).join('');
// Page publique d'un titre (partage, référencement) : /film/27205-inception, /serie/1396-breaking-bad.
const slug = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/&/g, ' et ')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'titre';
const titlePath = (media, id, title) => `/${media === 'tv' ? 'serie' : 'film'}/${id}-${slug(title)}`;
const euro = (v, currency = 'EUR') => Number(v).toLocaleString('fr-FR', { style: 'currency', currency });
const compact = (n) => (n >= 1e6 ? `${note(n / 1e6)} M` : n >= 1e3 ? `${Math.round(n / 1e3)} k` : String(n || 0));
// Date locale AAAA-MM-JJ (aujourd'hui + offset jours).
const isoDay = (offset = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const longDay = (iso) => new Date(`${iso.slice(0, 10)}T12:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
const hhmm = (at) => at.slice(11, 16).replace(':', 'h');
const epCode = (s, e) => `S${s}E${e}`;

// Annonce aux lecteurs d'écran (zone #live).
function announce(msg) {
  const live = document.getElementById('live');
  if (!live) return;
  live.textContent = '';
  requestAnimationFrame(() => { live.textContent = msg; });
}

// Partage : feuille native sur mobile, sinon lien copié.
async function shareLink(url, title) {
  if (navigator.share && matchMedia('(hover: none)').matches) {
    try { await navigator.share({ title, url }); return; } catch (err) { if (err.name === 'AbortError') return; }
  }
  try {
    await navigator.clipboard.writeText(url);
    toast('Lien copié.');
  } catch {
    toast(url);
  }
}

// Films et séries partagent les mêmes cartes : un titre TMDB est ramené à la forme « film » + `media`.
//   Clé unique : 'movie:27205', 'tv:1396' (un film et une série peuvent avoir le même id).
function norm(item, media) {
  const m = media || item.media || item.media_type || 'movie';
  return {
    ...item,
    media: m,
    title: item.title || item.name || '',
    original_title: item.original_title || item.original_name,
    release_date: item.release_date || item.first_air_date || '',
  };
}
const keyOf = (m) => `${m.media || 'movie'}:${m.id}`;
const kindLabel = (media) => (media === 'tv' ? 'Série' : 'Film');
const mapLimit = async (items, size, fn) => {
  const queue = [...items];
  await Promise.all(Array.from({ length: size }, async () => { while (queue.length) await fn(queue.shift()); }));
};

async function tmdb(path, params = {}) {
  const res = await fetch(`/api/tmdb/${path}?${new URLSearchParams(params)}`);
  const data = await res.json();
  if (!res.ok) throw new Error(data.status_message || data.error || `Erreur TMDB ${res.status}`);
  return data;
}
// JSON du serveur ; message clair si la route n'existe pas (serveur lancé avant une mise à jour) ou en cas d'erreur.
const getJson = (url) => fetch(url).then(async (r) => {
  const text = await r.text();
  let data = null;
  try { data = JSON.parse(text); } catch { /* réponse texte */ }
  if (r.ok && data !== null) return data;
  if (r.status === 404 && url.startsWith('/api/') && (data === null || data.error === 'Route inconnue')) {
    throw new Error('Serveur pas à jour : arrête-le (Ctrl+C) puis relance « npm start ».');
  }
  throw new Error(data?.error || `Erreur du serveur (${r.status}).`);
});
const putJson = (url, value) =>
  fetch(url, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(value) });

// action : { label, run } — bouton dans le message (« Annuler »).
// Une fenêtre modale passe au-dessus de tout : le toast va dedans pour rester visible.
const toastHost = () => [...document.querySelectorAll('dialog[open]')].pop() || document.body;
function toast(msg, action) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.setAttribute('role', 'status');
  el.textContent = msg;
  if (action) {
    el.classList.add('act-toast');
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'toast-act';
    b.textContent = action.label;
    b.onclick = () => { el.remove(); action.run(); };
    el.append(b);
  }
  toastHost().append(el);
  setTimeout(() => el.remove(), action ? 6000 : 4000);
}

// Images .fade : fondu à l'arrivée, une fois chargées.
function fadeIn(root) {
  root.querySelectorAll('img.fade:not(.in)').forEach((im) => {
    if (im.complete) im.classList.add('in');
    else { im.onload = () => im.classList.add('in'); im.onerror = im.onload; }
  });
}

// Liste de suggestions sous un champ texte : ↑ ↓ Entrée Échap, clic.
//   search(q) → Promise<items>, render(item) → html, pick(item) appelé au choix.
function autocomplete(input, { search, render, pick, min = 2 }) {
  const list = document.createElement('div');
  list.className = 'ac-list';
  list.hidden = true;
  input.parentElement.classList.add('ac');
  input.after(list);
  let items = [];
  let active = -1;
  let token = 0;
  const close = () => { list.hidden = true; active = -1; };
  const highlight = () => list.querySelectorAll('.ac-item').forEach((el, i) => el.classList.toggle('active', i === active));
  const choose = (i) => { const item = items[i]; close(); if (item) pick(item); };
  const update = debounce(async () => {
    const q = input.value.trim();
    const t = ++token;
    if (q.length < min) return close();
    const found = await search(q).catch(() => []);
    if (t !== token || document.activeElement !== input) return;
    items = found;
    active = -1;
    list.innerHTML = items.map((it, i) => `<div class="ac-item" data-i="${i}">${render(it)}</div>`).join('');
    list.hidden = !items.length;
  }, 220);
  input.addEventListener('input', update);
  input.addEventListener('keydown', (e) => {
    if (list.hidden) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      // -1 = rien de sélectionné (Entrée lance la recherche normale).
      const n = items.length;
      if (e.key === 'ArrowDown') active = active + 1 >= n ? -1 : active + 1;
      else active = active - 1 < -1 ? n - 1 : active - 1;
      highlight();
    } else if (e.key === 'Enter' && active >= 0) {
      e.preventDefault();
      e.stopPropagation();
      choose(active);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  });
  // mousedown : avant le blur du champ.
  list.addEventListener('mousedown', (e) => {
    const el = e.target.closest('.ac-item');
    if (!el) return;
    e.preventDefault();
    choose(Number(el.dataset.i));
  });
  input.addEventListener('blur', () => setTimeout(close, 100));
  return { close, cancel: () => { token++; close(); } };
}

const DEPARTMENTS = {
  Acting: 'Interprétation', Directing: 'Réalisation', Writing: 'Scénario', Production: 'Production', Sound: 'Musique',
  Camera: 'Image', Editing: 'Montage', Art: 'Décors', 'Costume & Make-Up': 'Costumes', 'Visual Effects': 'Effets visuels', Lighting: 'Lumière', Crew: 'Équipe',
};
const deptLabel = (d) => DEPARTMENTS[d] || d || '';
const knownFor = (p) => (p.known_for || []).map((k) => k.title || k.name).filter(Boolean).slice(0, 2).join(', ');
const personRow = (p) => `${p.profile_path ? `<img class="ac-img round" src="${img(p.profile_path, 'w45')}" alt="">` : `<span class="ac-img round avatar-ph">${esc(initials(p.name))}</span>`}
  <span><b>${esc(p.name)}</b><small>${esc([deptLabel(p.known_for_department), knownFor(p)].filter(Boolean).join(' · '))}</small></span>`;
// Rôles possibles d'une personne (filtre Découvrir et onglets de sa page).
const ROLE_LABELS = [
  ['any', 'Tous rôles'], ['act', 'Interprétation'], ['dir', 'Réalisation'], ['write', 'Scénario'], ['prod', 'Production'],
  ['music', 'Musique'], ['photo', 'Image'], ['edit', 'Montage'],
];
const DEPT_TAB = { Acting: 'act', Directing: 'dir', Writing: 'write', Production: 'prod', Sound: 'music', Camera: 'photo', Editing: 'edit' };
const searchPeople = (query) => tmdb('search/person', { query, include_adult: false }).then((d) => d.results.slice(0, 7));

// ─── État ────────────────────────────────────────────────────────────────────

const state = {
  region: 'FR',
  settings: {},     // { providers: [{id, name, logo}], filters: {...} }
  library: {},      // { ['movie:27205' | 'tv:1396']: { ...titre, media, watchlist, seen, rating } }
  genreNames: {},   // { id: 'Action' } — genres films + séries
  genreIds: { movie: [], tv: [] },
  filterValues: defaultValues(),
  replay: new Map(), // { [clé]: film ou série en replay (france.tv, arte.tv…) avec ses offres `replays` } — construit par le serveur
  lists: {},        // { [id]: { id, name, description, items: [titre], createdAt, updatedAt } } — listes partagées (/liste/<id>)
  people: {},       // { [id]: { id, name, color, createdAt, library } } — profils de mes proches (data/people.json)
  signals: {},      // { [clé]: { opens, trailer, watched, skips, pass, asked, at, …titre } } — signaux implicites (data/signals.json)
};

// Service "virtuel" : france.tv n'est pas dans TMDB/JustWatch, ses films viennent de /api/replay.
// (Les films arte.tv de /api/replay sont rattachés au service Arte de TMDB, id 234.)
const REPLAY_PROVIDER = { provider_id: -1, provider_name: 'france.tv', logo_url: '/francetv.svg' };
// Films du domaine public sur archive.org (serveur : archive.js) — ajoutés aux offres gratuites.
const ARCHIVE_PROVIDER = { provider_id: -2, provider_name: 'Archive.org', logo_url: '/archive.svg' };
const isFree = (x) => x.provider_id < 0 || FREE_PROVIDERS.includes(x.provider_id);

const myProvider = (id) => (state.settings.providers || []).find((p) => p.id === id);
const myProviderIds = () => (state.settings.providers || []).map((p) => p.id);
const ctx = () => ({ media: state.filterValues.media, providers: myProviderIds().filter((id) => id > 0), library: state.library,
  isSeen: (m) => !!state.library[keyOf(m)]?.seen || seenByOthers(m) });
// Film replay disponible sur un de mes services.
const replayMine = (m) => { const mine = new Set(myProviderIds()); return m.replays.some((o) => mine.has(o.provider_id)); };
const replayOn = () => [...state.replay.values()].some(replayMine);

const saveSettings = debounce(() => putJson('/api/settings', state.settings), 400);
const saveLibrary = debounce(() => putJson('/api/library', state.library), 300);
const saveLists = debounce(() => putJson('/api/lists', state.lists), 300);
const saveSignals = debounce(() => putJson('/api/signals', state.signals), 1500);

// ─── Signaux implicites : ce que je regarde sans le noter ────────────────────
// Fiche ouverte, bande-annonce lancée, regardée ou zappée dans le Zapping, « Pas pour moi ». taste.js en tire des envies.
// tasteVersion change à chaque avis (et « Pas pour moi ») : Pour toi est recalculé. Les autres signaux, plus faibles,
// le font recalculer tous les cinq.
let tasteVersion = 0;
let quietSignals = 0;
const SIGNAL_MAX = 1500;
function signal(m, field, value) {
  if (!m?.id) return;
  const key = keyOf(m);
  const s = (state.signals[key] ||= {});
  const genres = m.genre_ids?.length ? m.genre_ids : m.genres?.length ? m.genres.map((g) => g.id) : s.genre_ids || [];
  Object.assign(s, { media: m.media || 'movie', id: m.id, title: m.title, poster_path: m.poster_path, release_date: m.release_date,
    genre_ids: genres, original_language: m.original_language || s.original_language });
  s[field] = value === undefined ? (s[field] || 0) + 1 : value;
  s.at = Date.now();
  const keys = Object.keys(state.signals);
  if (keys.length > SIGNAL_MAX) {
    keys.sort((a, b) => (state.signals[a].at || 0) - (state.signals[b].at || 0)).slice(0, keys.length - SIGNAL_MAX).forEach((k) => delete state.signals[k]);
  }
  if (field === 'pass') tasteVersion++; else quietSignals++;
  saveSignals();
}
function unsignal(m, field) {
  const s = state.signals[keyOf(m)];
  if (!s) return;
  delete s[field];
  tasteVersion++;
  saveSignals();
}

// ─── Listes personnalisées ───────────────────────────────────────────────────

const newListId = () => Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => (b % 36).toString(36)).join('');
const listItem = (m) => ({
  media: m.media || 'movie', id: m.id, title: m.title, poster_path: m.poster_path, release_date: m.release_date,
  vote_average: m.vote_average, vote_count: m.vote_count, genre_ids: m.genre_ids || (m.genres || []).map((g) => g.id),
});
const inList = (list, m) => list.items.some((it) => keyOf(it) === keyOf(m));
const sortedLists = () => Object.values(state.lists).sort((a, b) => b.updatedAt - a.updatedAt);

function toggleInList(id, m, on) {
  const list = state.lists[id];
  if (!list) return;
  list.items = list.items.filter((it) => keyOf(it) !== keyOf(m));
  if (on) list.items.unshift(listItem(m));
  list.updatedAt = Date.now();
  saveLists();
}

function createList(name, first) {
  const id = newListId();
  const now = Date.now();
  state.lists[id] = { id, name: name.trim().slice(0, 80) || 'Ma liste', description: '', items: first ? [listItem(first)] : [], createdAt: now, updatedAt: now };
  saveLists();
  return id;
}

// ─── Disponibilités ──────────────────────────────────────────────────────────

const providerCache = new Map();

function providersFor(m) {
  const key = keyOf(m);
  if (!providerCache.has(key)) {
    providerCache.set(
      key,
      tmdb(`${m.media || 'movie'}/${m.id}/watch/providers`).then((d) => d.results?.[state.region] || {}).catch(() => ({})),
    );
  }
  return Promise.all([providerCache.get(key), archiveFor(m)]).then(([p, arch]) => withArchive(withReplay(p, key), arch));
}

// Domaine public : seulement les films anciens (avant 1980), un appel par film.
const archiveCache = new Map();
function archiveFor(m) {
  const y = Number(year(m.release_date));
  if (m.media === 'tv' || !y || y >= 1980) return Promise.resolve(null);
  const key = keyOf(m);
  if (!archiveCache.has(key)) {
    const q = new URLSearchParams({ title: m.title, original: m.original_title || '', year: y });
    archiveCache.set(key, getJson(`/api/archive?${q}`).then((d) => d.item).catch(() => null));
  }
  return archiveCache.get(key);
}

// Liens directs vers la fiche du titre sur chaque plateforme (JustWatch, via le serveur), un appel par titre.
// Réponse complète : { links, prices (location / achat), leaving (départs annoncés), scores (IMDb, RT), imdbId }.
const linksCache = new Map();
const titleQuery = (m) => new URLSearchParams({ media: m.media || 'movie', id: m.id, title: m.title || '', original: m.original_title || '', year: year(m.release_date) });
function linksFull(m) {
  const key = keyOf(m);
  if (!linksCache.has(key)) {
    linksCache.set(key, getJson(`/api/links?${titleQuery(m)}`).catch(() => { linksCache.delete(key); return {}; }));
  }
  return linksCache.get(key);
}
const linksFor = (m) => linksFull(m).then((d) => d.links || []);

const withArchive = (p, arch) => (arch
  ? { ...p, free: [...(p.free || []), { ...ARCHIVE_PROVIDER, url: arch.url, embed: `https://archive.org/embed/${arch.identifier}` }] }
  : p);

// Ajoute les offres replay du titre (lien direct + date de fin) : complète l'offre JustWatch existante, sinon l'ajoute en gratuit.
function withReplay(p, key) {
  const offers = state.replay.get(key)?.replays;
  if (!offers) return p;
  const out = { ...p, free: [...(p.free || [])] };
  for (const o of offers) {
    const list = ['flatrate', 'ads', 'free'].find((k) => out[k]?.some((x) => x.provider_id === o.provider_id));
    if (list) out[list] = out[list].map((x) => (x.provider_id === o.provider_id ? { ...x, url: o.url, until: o.until } : x));
    else out.free.push(o);
  }
  return out;
}

let replayReady = null;
async function loadReplay() {
  try {
    const { items = [] } = await getJson('/api/replay');
    state.replay = new Map(items.map((m) => norm(m)).map((m) => [keyOf(m), m]));
  } catch {
    return;
  }
  foryouCache = null;
  if (state.replay.size && replayOn() && currentView !== 'home' && currentView !== 'service') refreshView(); // ces deux pages l'attendent rangée par rangée
}

// Arrivées JustWatch du jour : TMDB peut avoir un ou deux jours de retard, on les ajoute aux abonnements.
function withArrivals(p = {}, arrivals) {
  if (!arrivals?.length) return p;
  const known = new Set(Object.values(p).flatMap((l) => (Array.isArray(l) ? l.map((x) => x.provider_id) : [])));
  const logo = (id) => state.settings.providers?.find((x) => x.id === id)?.logo;
  const extra = arrivals.filter((a) => !known.has(a.id)).map((a) => ({ provider_id: a.id, provider_name: a.name, logo_path: logo(a.id) }));
  return extra.length ? { ...p, flatrate: [...(p.flatrate || []), ...extra] } : p;
}

// Fiche TMDB + offres en une seule requête ; les offres rejoignent le cache de providersFor.
async function detailsWithProviders(media, id) {
  const d = await tmdb(`${media}/${id}`, { append_to_response: 'watch/providers' });
  const key = `${media}:${id}`;
  if (!providerCache.has(key)) providerCache.set(key, Promise.resolve(d['watch/providers']?.results?.[state.region] || {}));
  return d;
}

function availability(p = {}) {
  const mine = new Set(myProviderIds());
  const subs = [...(p.flatrate || []), ...(p.ads || []), ...(p.free || [])];
  // "Netflix" et "Netflix Standard with Ads" = même service à l'écran.
  const base = (x) => x.provider_name.replace(/\s+(standard\s+)?with ads$/i, '').toLowerCase();
  // Doublon : on garde l'offre ouverte en direct plutôt que celle réglée « via Canal+ » (Netflix coché aussi via Canal+).
  const uniq = (list) => {
    const seen = new Map();
    for (const x of list) {
      const k = base(x);
      if (!seen.has(k) || (viaOf(seen.get(k)) && !viaOf(x))) seen.set(k, x);
    }
    return [...seen.values()];
  };
  // Gratuit = offres free/ads JustWatch, replay local, archive.org, services gratuits connus (Arte, TF1+…).
  const freeIds = new Set([...(p.ads || []), ...(p.free || [])].map((x) => x.provider_id));
  const free = (x) => isFree(x) || freeIds.has(x.provider_id);
  const mineList = uniq(subs.filter((x) => mine.has(x.provider_id)));
  return {
    link: p.link,
    mine: mineList, // abos + replay cochés
    paid: mineList.filter((x) => !free(x)), // vrais abonnements (Canal+, Netflix…)
    // Dispo chez moi uniquement en replay : date de fin la plus tardive.
    leaving: mineList.length && mineList.every((x) => x.until) ? mineList.map((x) => x.until).sort().at(-1) : null,
    free: uniq(subs.filter((x) => !mine.has(x.provider_id) && free(x))), // gratuit et légal, hors services cochés
    otherSubs: uniq(subs.filter((x) => !mine.has(x.provider_id) && !free(x))),
    rentBuy: uniq([...(p.rent || []), ...(p.buy || [])]),
  };
}

// Service inclus dans un autre abonnement (ex. HBO Max dans Canal+) : réglé dans Réglages, ouvert chez l'hôte.
// Les variantes « avec pub » suivent le réglage du service de base (Netflix direct → Netflix avec pub direct aussi).
const viaOf = (provider) => {
  const list = state.settings.providers || [];
  const me = list.find((p) => p.id === provider.provider_id);
  if (!me) return undefined;
  const base = list.find((p) => p.id !== me.id && p.name.toLowerCase() === cleanName(me.name).toLowerCase());
  return (base || me).via;
};

// canalplus.com n'a pas d'URL de recherche : « \ » de DuckDuckGo saute directement au 1er résultat (la fiche Canal+).
const canalUrl = (movie) => {
  const hint = movie.media === 'tv' ? 'série' : year(movie.release_date);
  return `https://duckduckgo.com/?q=${encodeURIComponent(`\\site:canalplus.com "${movie.title}" ${hint}`)}`;
};

// Lien "un clic je regarde" : fiche du titre sur la plateforme (lien direct), sinon sa recherche, sinon page JustWatch/TMDB.
// Offre avec pub (Netflix Standard with Ads, Prime with Ads) : même fiche que l'offre de base, rapprochée par le nom.
// Services ouverts chez Canal+ : fiche canalplus.com de l'abonnement, sinon celle de Canal VOD (même page, autre offre).
const CANAL_IDS = [381, 58];
const deepLink = (links, provider) => links.find((l) => l.id === provider.provider_id)?.url
  || links.find((l) => cleanName(l.name).toLowerCase() === cleanName(provider.provider_name).toLowerCase())?.url;
function watchUrl(provider, movie, link, links = []) {
  const q = encodeURIComponent(movie.title);
  if (provider.url) return provider.url;
  const name = provider.provider_name.toLowerCase();
  if (viaOf(provider) === 'canal' || name.startsWith('canal+')) return CANAL_IDS.map((id) => links.find((l) => l.id === id)?.url).find(Boolean) || canalUrl(movie);
  const direct = deepLink(links, provider);
  if (direct) return direct;
  if (name.includes('netflix')) return `https://www.netflix.com/search?q=${q}`;
  if (name.includes('prime video') || name === 'amazon video') return `https://www.primevideo.com/search/ref=atv_nb_sr?phrase=${q}`;
  if (name.startsWith('youtube')) return `https://www.youtube.com/results?search_query=${q}`;
  if (name.startsWith('google play')) return `https://play.google.com/store/search?q=${q}&c=movies`;
  if (name === 'arte') return `https://www.arte.tv/fr/search/?q=${q}`;
  if (name === 'apple tv') return `https://tv.apple.com/fr/search?term=${q}`;
  return link || `https://www.themoviedb.org/${movie.media || 'movie'}/${movie.id}/watch?locale=${state.region}`;
}

// Lecture dans l'app : seules quelques sources se laissent intégrer. Canal+, Netflix, Prime, france.tv… l'interdisent (DRM + anti-iframe).
function embedUrl(provider) {
  if (provider.embed) return provider.embed;
  const arte = provider.url?.match(/arte\.tv\/\w+\/videos\/(\d{6}-\d{3}-[A-Z])/);
  return arte ? `https://www.arte.tv/embeds/fr/${arte[1]}` : null;
}

function play(src, title) {
  const dlg = $('#player');
  const body = $('#player-body');
  dlg.showModal(); // avant l'iframe : sinon Chrome peut laisser la fiche au-dessus
  body.innerHTML = `<p class="player-title">${esc(title)}</p>
    <div class="frame"><iframe src="${esc(src)}" title="${esc(title)}" allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
      allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></div>`;
  dlg.onclose = () => { body.innerHTML = ''; }; // coupe le son
}

// Clic = lecteur intégré ; Cmd/Ctrl-clic = ouvrir sur le site.
function bindPlay(root) {
  root.querySelectorAll('[data-play]').forEach((el) => {
    el.onclick = (e) => {
      if (e.metaKey || e.ctrlKey) return;
      e.preventDefault();
      play(el.dataset.play, el.dataset.title);
    };
  });
}

function logos(list, max = 4) {
  return list
    .slice(0, max)
    .map((p) => `<img class="logo" src="${logoSrc(p)}" alt="${esc(p.provider_name)}" title="${esc(p.provider_name)}">`)
    .join('');
}

// Trois niveaux : Inclus (mes abos) · Replay (gratuit, coché) · Gratuit (autre service gratuit légal),
// puis autre abo, location / achat.
function availabilityBadge(a) {
  const badge = (cls, label, list, max) => `<div class="avail ${cls}"><i class="dot"></i><span>${label}</span>${list ? `<span class="logos">${logos(list, max)}</span>` : ''}</div>`;
  const soon = a.leaving && new Date(a.leaving) - Date.now() < 14 * 864e5;
  const leaving = soon ? `<div class="leaving">${icon('clock')}Jusqu'au ${day(a.leaving)}</div>` : '';
  if (a.paid.length) return badge('ok', 'Inclus', a.mine) + leaving;
  if (a.mine.length) return badge('replay', 'Replay', a.mine) + leaving;
  if (a.free.length) return badge('free', 'Gratuit', a.free, 3);
  if (a.otherSubs.length) return badge('other', 'Autre abo', a.otherSubs, 3);
  if (a.rentBuy.length) return badge('rent', 'Location', a.rentBuy, 3);
  if (a.cinema) return badge('cinema', a.cinema);
  return badge('none', 'Pas en streaming');
}

// ─── Bibliothèque (à voir / vu / j'aime) ─────────────────────────────────────

function libEntry(movie) {
  const { media = 'movie', id, title, poster_path, release_date, vote_average, vote_count, runtime } = movie;
  const genre_ids = movie.genre_ids || (movie.genres || []).map((g) => g.id);
  const entry = (state.library[keyOf(movie)] ||= { media, id, title, poster_path, release_date, vote_average, vote_count, genre_ids });
  if (runtime && !entry.runtime) entry.runtime = runtime;
  return entry;
}

function setLib(movie, patch) {
  const key = keyOf(movie);
  const entry = Object.assign(libEntry(movie), patch, { updatedAt: Date.now() });
  if ((patch.seen || patch.rating) && !entry.seen) entry.seenAt = Date.now();
  if (patch.seen || patch.rating) { entry.seen = true; entry.watchlist = false; delete entry.paused; delete entry.pos; }
  if (patch.seen === false) delete entry.seenAt;
  if (patch.seen === false) { entry.rating = null; delete entry.stars; }
  if (entry.stars == null) delete entry.stars;
  tasteVersion++;
  if (!entry.watchlist && !entry.seen && !entry.follow && !entry.paused && !hasProgress(entry)) delete state.library[key];
  saveLibrary();
  if (appReady && currentView === 'home') renderResume();
  document.querySelectorAll(`[data-key="${key}"]`).forEach(updateActions);
  document.querySelectorAll(`.journal[data-jkey="${key}"]`).forEach(fillJournal);
  document.querySelectorAll(`.rater[data-rkey="${key}"]`).forEach((el) => updateRater(el));
  if (currentView === 'list') renderList({ still: true });
}

const hasProgress = (e) => Object.values(e.progress || {}).some((l) => l.length);

const ACTIONS = [['watchlist', 'bookmark', 'À voir'], ['seen', 'check', 'Déjà vu'], ['up', 'thumb-up', "J'aime"], ['down', 'thumb-down', "Je n'aime pas"]];

function actionsHtml(key) {
  return `<div class="actions" data-key="${key}">${ACTIONS
    .map(([act, ic, label]) => `<button type="button" data-act="${act}" title="${label}" aria-label="${label}" aria-pressed="false">${icon(ic)}</button>`)
    .join('')}</div>`;
}

function updateActions(el) {
  const e = state.library[el.dataset.key] || {};
  const w = weightOf(e); // les étoiles allument aussi le pouce (4 étoiles → J'aime)
  el.querySelectorAll('[data-act]').forEach((b) => {
    const act = b.dataset.act;
    const on = act === 'watchlist' ? !!e.watchlist : act === 'seen' ? !!e.seen : act === 'up' ? w > 0 : w < 0;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', on);
  });
}

function bindActions(root, movie) {
  const el = root.querySelector('.actions');
  updateActions(el);
  el.addEventListener('click', (ev) => {
    ev.stopPropagation();
    const act = ev.target.closest('button')?.dataset.act;
    if (!act) return;
    const e = state.library[keyOf(movie)] || {};
    if (act === 'watchlist') setLib(movie, { watchlist: !e.watchlist });
    if (act === 'seen') setLib(movie, { seen: !e.seen });
    if (act === 'up' || act === 'down') setLib(movie, thumbPatch(e, act));
    if (!e.seen && state.library[keyOf(movie)]?.seen) seenTogether(movie);
  });
}

// ─── Cartes ──────────────────────────────────────────────────────────────────

// Disponibilités chargées quand la carte approche de l'écran (filmographies de 200 films…).
const availObserver = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    availObserver.unobserve(e.target);
    e.target.loadAvail();
  }
}, { rootMargin: '400px' });

const posterSet = (p) => `${img(p, 'w185')} 185w, ${img(p, 'w342')} 342w, ${img(p, 'w500')} 500w`;
function card(movie, { avail, eager = false } = {}) {
  const el = document.createElement('article');
  el.className = 'card';
  el.tabIndex = 0;
  el.dataset.key = keyOf(movie);
  // `_role` : personnage ou poste, sur la page d'une personne.
  const tag = movie._role || (movie.media === 'tv' ? 'Série' : state.genreNames[movie.genre_ids?.[0]] || '');
  const sub = [movie.vote_count ? `${icon('star', 'star')}${note(movie.vote_average)}` : '', year(movie.release_date), esc(tag)]
    .filter(Boolean).join(' · ');
  el.innerHTML = `
    <div class="poster">
      ${movie.poster_path ? `<img class="fade" loading="${eager ? 'eager' : 'lazy'}" decoding="async" src="${img(movie.poster_path)}" srcset="${posterSet(movie.poster_path)}" sizes="(max-width: 600px) 46vw, (max-width: 1100px) 24vw, 200px" alt="">` : `<div class="noposter"><span>${esc(movie.title)}</span></div>`}
      ${actionsHtml(keyOf(movie))}
    </div>
    <div class="meta">
      <div class="title" title="${esc(movie.title)}">${esc(movie.title)}</div>
      <div class="sub">${sub}</div>
      ${movie._why ? `<div class="why" title="${esc(movie._why)}">${esc(movie._why)}</div>` : ''}
      <div class="avail-slot"><div class="avail loading"></div></div>
    </div>`;
  const poster = el.querySelector('.poster img');
  if (poster) {
    poster.onload = () => poster.classList.add('in');
    poster.onerror = () => { poster.outerHTML = `<div class="noposter"><span>${esc(movie.title)}</span></div>`; };
  }
  bindActions(el, movie);
  el.addEventListener('click', () => openTitle(movie.media, movie.id));
  el.addEventListener('keydown', (e) => {
    if (e.target === el && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openTitle(movie.media, movie.id); }
  });
  const fill = (a) => { el.querySelector('.avail-slot').innerHTML = availabilityBadge(a); };
  if (avail) fill(avail);
  else {
    el.loadAvail = () => providersFor(movie).then((p) => fill({ ...availability(withArrivals(p, movie._arrivals)), cinema: movie._cinema }));
    availObserver.observe(el);
  }
  return el;
}

// still : pas d'animation d'entrée (mise à jour sur place).
function renderGrid(grid, movies, opts = {}) {
  if (!opts.append) grid.innerHTML = '';
  movies.forEach((m, i) => {
    const el = card(m, { avail: m._avail, eager: !opts.append && i < 6 });
    if (opts.still) el.style.animation = 'none';
    else el.style.setProperty('--i', Math.min(i, 12));
    grid.append(el);
  });
  if (!grid.children.length) grid.innerHTML = `<p class="empty">${opts.empty || 'Aucun titre.'}</p>`;
}

// ─── Découvrir ───────────────────────────────────────────────────────────────

let discoverPage = 1;
let discoverToken = 0;
let discoverReplay = []; // titres replay pas encore affichés pour la recherche en cours
let discoverBusy = false; // une page est en cours de chargement
let autoMore = true; // défilement infini (coupé après une erreur : le bouton « Plus de résultats » prend le relais)

// Défilement infini : la page suivante se charge à l'approche du bas de la grille.
const moreObserver = new IntersectionObserver((entries) => {
  if (entries[0].isIntersecting && !discoverBusy && autoMore && currentView === 'discover' && !$('#discover-more').hidden) runDiscover({ more: true });
}, { rootMargin: '800px 0px' });

// Barre d'outils : Films / Séries, Où regarder, tri, bouton Filtres. Les autres filtres vivent dans le panneau.
const TOOLBAR_IDS = ['media', 'where', 'sort'];
const WHERE_SHORT = { mine: 'Mes abos', replay: 'Gratuit', all: 'Partout' };
const filterDef = (id) => FILTERS.find((f) => f.id === id);

function renderToolbar() {
  const bar = $('#toolbar');
  const v = state.filterValues;
  if (!bar.childElementCount) {
    const seg = (id, short = {}) => `<div class="seg" role="group" aria-label="${esc(filterDef(id).label)}" data-filter="${id}">${filterDef(id).options
      .map(([val, lab]) => `<button type="button" data-v="${esc(val)}" title="${esc(lab)}">${esc(short[val] || lab)}</button>`).join('')}</div>`;
    bar.innerHTML = `${seg('media')}${seg('where', WHERE_SHORT)}<span class="spacer"></span>
      <select class="select" data-filter="sort" aria-label="Trier par"></select>
      <button type="button" class="pill" id="filters-open" aria-controls="filter-panel" aria-expanded="false">${icon('sliders')}<span>Filtres</span><span class="badge" hidden></span></button>`;
    bar.querySelectorAll('.seg').forEach((s) => {
      s.onclick = (e) => {
        const b = e.target.closest('button');
        if (b && b.dataset.v !== String(state.filterValues[s.dataset.filter])) setFilter(s.dataset.filter, b.dataset.v);
      };
    });
    bar.querySelector('select').onchange = (e) => setFilter('sort', e.target.value);
    $('#filters-open').onclick = toggleFilters;
  }
  bar.querySelectorAll('.seg').forEach((s) => s.querySelectorAll('button').forEach((b) => {
    const on = b.dataset.v === String(v[s.dataset.filter]);
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', on);
  }));
  // Une ambiance peut fixer un tri absent de la liste : on l'ajoute pour qu'il reste visible.
  const sort = filterDef('sort');
  const options = sort.options.some(([val]) => String(val) === String(v.sort)) ? sort.options : [...sort.options, [v.sort, String(v.sort)]];
  const select = bar.querySelector('select');
  select.innerHTML = options.map(([val, lab]) => `<option value="${esc(val)}">${esc(lab)}</option>`).join('');
  select.value = v.sort;
  const n = panelChanges().length;
  const badge = bar.querySelector('.badge');
  badge.hidden = !n;
  badge.textContent = n;
  const open = filtersOpen();
  $('#filters-open').classList.toggle('on', open);
  $('#filters-open').setAttribute('aria-expanded', open);
}

// Réglage par défaut du panneau pour le type affiché (les genres exclus diffèrent entre films et séries).
const panelDefaults = () => forMedia({ ...defaultValues(), media: state.filterValues.media });
// Forme comparable d'une valeur : listes triées, personnes avec leur rôle.
const normalize = (x) => JSON.stringify(Array.isArray(x)
  ? x.map((e) => (e && typeof e === 'object' ? `${e.id}:${e.role || ''}` : e)).sort()
  : x);
// Filtres du panneau qui s'écartent du réglage par défaut.
function panelChanges() {
  const d = panelDefaults();
  return FILTERS.filter((f) => !TOOLBAR_IDS.includes(f.id) && normalize(state.filterValues[f.id]) !== normalize(d[f.id]));
}

// Libellé court d'un filtre actif (étiquette retirable sous la barre d'outils).
function filterSummary(f, v) {
  const names = (ids) => ids.map((id) => state.genreNames[id]).filter(Boolean).join(', ');
  const option = (val) => f.options?.find(([o]) => String(o) === String(val))?.[1] ?? String(val);
  const num = (x) => Number(x).toLocaleString('fr-FR');
  switch (f.id) {
    case 'people': return v.map((p) => p.name).join(', ');
    case 'platforms': return v.map((id) => cleanName(myProvider(id)?.name || String(id))).join(', ');
    case 'genres': return names(v);
    case 'keywords': return v.map((k) => k.name).join(', ');
    case 'excludeGenres': return v.length ? `Sans : ${names(v)}` : 'Aucune exclusion';
    case 'minRating': return v ? `Note ≥ ${note(v)}` : 'Toutes notes';
    case 'minVotes': return v ? `${num(v)}+ votes` : 'Toute notoriété';
    case 'maxVotes': return v ? `Moins de ${num(v)} votes` : 'Sans plafond de votes';
    case 'years': return v.from && v.to ? `${v.from}–${v.to}` : v.from ? `Depuis ${v.from}` : v.to ? `Jusqu'à ${v.to}` : 'Toutes années';
    case 'maxRuntime': return v ? `${runtime(v)} max` : 'Toutes durées';
    case 'language': return v ? `Langue : ${option(v).toLowerCase()}` : 'Toutes langues';
    case 'hideSeen': return v ? 'Vus masqués' : 'Vus inclus';
    default: return f.type === 'select' ? option(v) : f.label;
  }
}

function renderActiveFilters() {
  const box = $('#active-filters');
  const hadFocus = box.contains(document.activeElement);
  const changes = panelChanges();
  const d = panelDefaults();
  box.hidden = !changes.length;
  box.innerHTML = changes.map((f) => {
    const label = filterSummary(f, state.filterValues[f.id]);
    return `<button type="button" class="tag" data-id="${f.id}" aria-label="Retirer le filtre : ${esc(label)}"><span>${esc(label)}</span>${icon('close')}</button>`;
  }).join('') + (changes.length > 1 ? '<button type="button" class="text-btn" data-clear>Tout effacer</button>' : '');
  box.onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.hasAttribute('data-clear')) resetPanelFilters();
    else setFilter(b.dataset.id, structuredClone(d[b.dataset.id]));
  };
  if (hadFocus) (box.querySelector('button') || $('#filters-open'))?.focus({ preventScroll: true });
}

// Remet le panneau à zéro sans toucher à Films / Séries, Où regarder ni au tri.
function resetPanelFilters() {
  const { media, where, sort } = state.filterValues;
  applyValues({ ...defaultValues(), media, where, sort }, null);
}

// ─── Panneau des filtres (à droite ; feuille du bas sur mobile) ──────────────

const filtersOpen = () => $('#filter-panel').classList.contains('open');

function openFilters() {
  const panel = $('#filter-panel');
  panel.inert = false;
  panel.classList.add('open');
  $('#scrim').classList.add('show');
  document.body.classList.add('filters-open');
  $('#filters-open')?.classList.add('on');
  $('#filters-open')?.setAttribute('aria-expanded', 'true');
  $('#filters-close').focus({ preventScroll: true });
}

function closeFilters() {
  const panel = $('#filter-panel');
  if (!panel.classList.contains('open')) return;
  const hadFocus = panel.contains(document.activeElement);
  panel.classList.remove('open');
  panel.inert = true;
  $('#scrim').classList.remove('show');
  document.body.classList.remove('filters-open');
  $('#filters-open')?.classList.remove('on');
  $('#filters-open')?.setAttribute('aria-expanded', 'false');
  if (hadFocus) $('#filters-open')?.focus({ preventScroll: true });
}

const toggleFilters = () => (filtersOpen() ? closeFilters() : openFilters());

function renderFilters() {
  const box = $('#filters');
  const scroller = $('#filters-scroll');
  const scrollTop = scroller.scrollTop;
  // Le panneau est reconstruit à chaque changement : on garde le défilement et le contrôle actif.
  const active = box.contains(document.activeElement) ? document.activeElement : null;
  const focusRow = active?.closest('.filter')?.dataset.f;
  const focusKey = active && (active.dataset.id || active.dataset.v || active.tagName);
  box.innerHTML = '';
  for (const f of FILTERS) {
    if (TOOLBAR_IDS.includes(f.id)) continue;
    const v = state.filterValues[f.id];
    const row = document.createElement('div');
    row.className = `filter filter-${f.type}`;
    row.dataset.f = f.id;
    const hint = f.hint ? `<p class="hint">${esc(f.hint)}</p>` : '';
    const label = (extra = '') => `<div class="filter-label"><span>${esc(f.label)}</span>${extra}</div>`;

    if (f.type === 'toggle') {
      row.innerHTML = `<label class="switch-row"><span>${esc(f.label)}</span><input type="checkbox" class="switch" ${v ? 'checked' : ''}></label>${hint}`;
      row.querySelector('input').onchange = (e) => setFilter(f.id, e.target.checked);
    }

    if (f.type === 'choice') {
      row.innerHTML = `${label()}<div class="seg">${f.options
        .map(([val, lab]) => `<button type="button" class="${val === v ? 'on' : ''}" data-v="${esc(val)}" aria-pressed="${val === v}">${esc(lab)}</button>`)
        .join('')}</div>${hint}`;
      row.querySelectorAll('.seg button').forEach((b) => { b.onclick = () => setFilter(f.id, b.dataset.v); });
    }

    if (f.type === 'people') {
      // Chaque personne : son rôle (réalisation, acteur…) — par défaut son métier principal.
      row.innerHTML = `${label()}<div class="chips">${v.map((p) => `<span class="person-chip" data-id="${p.id}">
          ${p.profile_path ? `<img src="${img(p.profile_path, 'w45')}" alt="">` : `<span class="avatar-ph">${esc(initials(p.name))}</span>`}<b>${esc(p.name)}</b>
          <select title="Rôle" aria-label="Rôle de ${esc(p.name)}">${ROLE_LABELS.map(([k, l]) => `<option value="${k}" ${k === (p.role || 'any') ? 'selected' : ''}>${l}</option>`).join('')}</select>
          <button type="button" class="x" data-id="${p.id}" aria-label="Retirer ${esc(p.name)}">${icon('close')}</button></span>`).join('')}</div>
        <div class="field-wrap"><input class="filter-input" type="search" placeholder="Réalisateur, acteur, compositeur…" aria-label="Ajouter une personne"></div>${hint}`;
      row.querySelectorAll('.person-chip').forEach((chip) => {
        const id = Number(chip.dataset.id);
        chip.querySelector('.x').onclick = () => setFilter(f.id, v.filter((p) => p.id !== id));
        chip.querySelector('select').onchange = (e) => setFilter(f.id, v.map((p) => (p.id === id ? { ...p, role: e.target.value } : p)));
      });
      autocomplete(row.querySelector('input'), {
        search: searchPeople,
        render: personRow,
        pick: ({ id, name, profile_path, known_for_department }) => {
          if (!v.some((p) => p.id === id)) setFilter(f.id, [...v, { id, name, profile_path, role: DEPT_TAB[known_for_department] || 'any' }]);
        },
      });
    }

    if (f.type === 'keywords') {
      // Thèmes prêts à cliquer + ceux ajoutés via la recherche.
      const extra = v.filter((k) => !THEMES.some((t) => t.id === k.id));
      const on = new Set(v.map((k) => k.id));
      row.innerHTML = `${label()}<div class="chips">${[...THEMES, ...extra]
        .map((k) => `<button type="button" class="chip${on.has(k.id) ? ' on' : ''}" data-id="${k.id}" aria-pressed="${on.has(k.id)}">${esc(k.name)}</button>`)
        .join('')}</div>
        <div class="field-wrap"><input class="filter-input" type="search" placeholder="Autre thème (en anglais : heist, revenge…)" aria-label="Ajouter un thème"></div>${hint}`;
      row.querySelectorAll('.chip').forEach((b) => {
        b.onclick = () => {
          const id = Number(b.dataset.id);
          const k = [...THEMES, ...extra].find((x) => x.id === id);
          setFilter(f.id, on.has(id) ? v.filter((x) => x.id !== id) : [...v, k]);
        };
      });
      autocomplete(row.querySelector('input'), {
        search: (query) => tmdb('search/keyword', { query }).then((d) => d.results.slice(0, 8)),
        render: (k) => esc(k.name),
        pick: ({ id, name }) => { if (!on.has(id)) setFilter(f.id, [...v, { id, name }]); },
      });
    }

    if (f.type === 'genres') {
      const ids = state.genreIds[state.filterValues.media]
        .filter((id) => !TV_JUNK.includes(id))
        .sort((a, b) => state.genreNames[a].localeCompare(state.genreNames[b], 'fr'));
      row.innerHTML = `${label()}<div class="chips">${ids
        .map((id) => `<button type="button" class="chip${f.exclude ? ' neg' : ''}${v.includes(id) ? ' on' : ''}" data-id="${id}" aria-pressed="${v.includes(id)}">${esc(state.genreNames[id])}</button>`)
        .join('')}</div>${hint}`;
      row.querySelectorAll('.chip').forEach((b) => {
        b.onclick = () => {
          const id = Number(b.dataset.id);
          setFilter(f.id, v.includes(id) ? v.filter((x) => x !== id) : [...v, id]);
        };
      });
    }

    if (f.type === 'range') {
      const fmt = (x) => esc(f.format(x)).replace(/(\d)\.(\d)/g, '$1,$2');
      const pct = (x) => ((x - f.min) / (f.max - f.min)) * 100;
      row.innerHTML = `${label(`<b>${fmt(v)}</b>`)}
        <input type="range" min="${f.min}" max="${f.max}" step="${f.step}" value="${v}" style="--p:${pct(v)}%" aria-label="${esc(f.label)}">${hint}`;
      const input = row.querySelector('input');
      input.oninput = () => {
        input.style.setProperty('--p', `${pct(Number(input.value))}%`);
        row.querySelector('.filter-label b').innerHTML = fmt(input.value);
      };
      input.onchange = () => setFilter(f.id, Number(input.value));
    }

    if (f.type === 'select') {
      // Une ambiance peut fixer une valeur absente de la liste : on l'ajoute pour qu'elle reste visible.
      const options = f.options.some(([val]) => String(val) === String(v)) ? f.options : [...f.options, [v, String(v)]];
      row.innerHTML = `${label()}<select class="select" aria-label="${esc(f.label)}">${options
        .map(([val, lab]) => `<option value="${esc(val)}" ${String(val) === String(v) ? 'selected' : ''}>${esc(lab)}</option>`)
        .join('')}</select>${hint}`;
      row.querySelector('select').onchange = (e) => {
        const raw = e.target.value;
        setFilter(f.id, typeof f.default === 'number' ? Number(raw) : raw);
      };
    }

    if (f.type === 'platforms') {
      // Mes services (hors replay virtuels) : aucun coché = tous.
      const list = (state.settings.providers || []).filter((p) => p.id > 0);
      row.innerHTML = `${label()}<div class="chips">${list.map((p) => {
        const on = v.includes(p.id);
        return `<button type="button" class="chip logo-chip${on ? ' on' : ''}" data-id="${p.id}" aria-pressed="${on}">${p.logo ? `<img src="${img(p.logo, 'w45')}" alt="">` : ''}${esc(cleanName(p.name))}</button>`;
      }).join('') || '<p class="hint">Choisis tes services dans Réglages.</p>'}</div>${hint}`;
      row.querySelectorAll('.chip').forEach((b) => {
        b.onclick = () => {
          const id = Number(b.dataset.id);
          setFilter(f.id, v.includes(id) ? v.filter((x) => x !== id) : [...v, id]);
        };
      });
    }

    if (f.type === 'years') {
      row.innerHTML = `${label()}<div class="years">
        <input type="number" inputmode="numeric" data-v="from" placeholder="de" min="1900" max="2100" value="${esc(v.from)}" aria-label="De l'année">
        <span aria-hidden="true">–</span>
        <input type="number" inputmode="numeric" data-v="to" placeholder="à" min="1900" max="2100" value="${esc(v.to)}" aria-label="Jusqu'à l'année"></div>${hint}`;
      const [from, to] = row.querySelectorAll('input');
      // Différé : en passant d'un champ à l'autre (Tab), le focus est restauré sur le bon champ.
      const update = () => setTimeout(() => setFilter(f.id, { from: from.value, to: to.value }));
      from.onchange = update;
      to.onchange = update;
    }

    box.append(row);
  }
  if (focusRow) {
    const row = box.querySelector(`.filter[data-f="${focusRow}"]`);
    const controls = row ? [...row.querySelectorAll('button, input, select')] : [];
    (controls.find((x) => (x.dataset.id || x.dataset.v || x.tagName) === focusKey) || controls[0])?.focus({ preventScroll: true });
  }
  scroller.scrollTop = scrollTop;
  renderToolbar();
  renderActiveFilters();
}

// Genres ramenés à ceux du type choisi (Action → « Action & Adventure » pour les séries, et inversement).
function forMedia(values) {
  const ids = state.genreIds[values.media];
  return { ...values, genres: convertGenres(values.genres, values.media, ids), excludeGenres: convertGenres(values.excludeGenres, values.media, ids) };
}

function setFilter(id, value) {
  state.filterValues[id] = value;
  if (id === 'media') state.filterValues = forMedia(state.filterValues);
  state.settings.filters = state.filterValues;
  state.settings.preset = null;
  saveSettings();
  renderFilters();
  renderPresets();
  runDiscover();
}

function applyValues(values, presetName) {
  state.filterValues = forMedia(values);
  state.settings.filters = state.filterValues;
  state.settings.preset = presetName;
  saveSettings();
  renderFilters();
  renderPresets();
  runDiscover();
}

// Ambiances : un clic applique, un second clic revient au réglage par défaut. Les emoji des noms ne sont pas affichés.
const presetLabel = (name) => name.replace(/^[\p{Extended_Pictographic}\p{Regional_Indicator}️‍\s]+/u, '');

function renderPresets() {
  const box = $('#presets');
  const x = box.scrollLeft;
  const focused = [...box.children].indexOf(document.activeElement);
  box.innerHTML = '';
  for (const p of PRESETS) {
    const on = state.settings.preset === p.name;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `preset${on ? ' on' : ''}`;
    b.textContent = presetLabel(p.name);
    b.setAttribute('aria-pressed', on);
    // Une ambiance garde « Où regarder » et Films/Séries sauf si elle les fixe elle-même.
    b.onclick = () => {
      const { where, media } = state.filterValues;
      if (on) applyValues({ ...defaultValues(), where, media }, null);
      else applyValues({ ...defaultValues(), where, media, ...structuredClone(p.values) }, p.name);
    };
    box.append(b);
  }
  box.scrollLeft = x;
  if (focused >= 0) box.children[focused]?.focus({ preventScroll: true });
}

async function runDiscover({ more = false } = {}) {
  const token = ++discoverToken;
  discoverBusy = true;
  discoverPage = more ? discoverPage + 1 : 1;
  const grid = $('#discover-grid');
  const moreBtn = $('#discover-more');
  moreBtn.hidden = true;
  if (more) grid.insertAdjacentHTML('beforeend', skeletons(6));
  else {
    autoMore = true;
    grid.innerHTML = skeletons(12);
    $('#discover-count').textContent = '';
  }
  const values = state.filterValues;
  const media = values.media;
  const noun = media === 'tv' ? ['série', 'séries'] : ['film', 'films'];
  const empty = `Aucun titre ne correspond. Assouplis un filtre (note, votes, années…)${values.people.length ? ' ou change le rôle de la personne' : ''}.`;
  try {
    const params = { ...buildParams(values, ctx()), include_adult: false, page: discoverPage };
    const cmp = compareBy(params.sort_by);
    if (values.people.length) return await discoverPeople(token, params, cmp, empty);
    // Titres en replay (france.tv, arte.tv : hors TMDB/JustWatch) : filtrés et triés ici, puis fusionnés avec les pages TMDB.
    if (!more) {
      const only = values.platforms || [];
      const onPlatforms = (m) => !only.length || m.replays.some((o) => only.includes(o.provider_id));
      const pool = values.where === 'all' ? [] : [...state.replay.values()]
        .filter((m) => m.media === media && (values.where === 'replay' || replayMine(m)) && onPlatforms(m) && matchParams(m, params) && keepMovie(m, values, ctx()));
      const refined = await refineKeywords(pool, values);
      if (token !== discoverToken) return;
      discoverReplay = refined.sort(cmp);
    }
    const data = await cachedDiscover(media, params);
    if (token !== discoverToken) return;
    const last = data.page >= data.total_pages;
    const shown = new Set([...grid.querySelectorAll('.card')].map((c) => c.dataset.key));
    let movies = data.results.map((m) => norm(m, media)).filter((m) => !shown.has(keyOf(m)) && keepMovie(m, values, ctx()));
    // On insère les titres replay qui se classent avant le dernier de la page (tous à la dernière page).
    const edge = movies.at(-1);
    const take = discoverReplay.filter((r) => last || !edge || cmp(r, edge) <= 0);
    discoverReplay = discoverReplay.filter((r) => !take.includes(r));
    const keys = new Set(movies.map(keyOf));
    movies = [...movies, ...take.filter((r) => !keys.has(keyOf(r)) && !shown.has(keyOf(r)))].sort(cmp);

    grid.querySelectorAll('.sk-card').forEach((el) => el.remove());
    if (!more) grid.innerHTML = '';
    renderGrid(grid, movies, { append: true, empty });
    if (!more) {
      const replayCount = take.length + discoverReplay.length;
      $('#discover-count').textContent = `${plural(data.total_results, ...noun)}${replayCount ? ` · ${replayCount} en replay` : ''}`;
    }
    moreBtn.hidden = last;
  } catch (err) {
    if (token !== discoverToken) return;
    grid.querySelectorAll('.sk-card').forEach((el) => el.remove());
    if (more) {
      discoverPage--;
      autoMore = false;
      moreBtn.hidden = false;
      toast(`Impossible de charger la suite : ${err.message}`);
    } else {
      grid.innerHTML = `<p class="empty error">${esc(err.message)}</p>`;
    }
  } finally {
    if (token === discoverToken) discoverBusy = false;
  }
}

// Découvrir instantané : pages /discover gardées 30 min dans le navigateur (rechargement, retour arrière).
const DISCOVER_TTL = 30 * 60_000;
const store = {
  get(key) { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* stockage plein ou bloqué */ } },
};
async function cachedDiscover(media, params) {
  const key = `discover:${media}:${new URLSearchParams(params)}`;
  const memo = store.get('films.discover') || {};
  const hit = memo[key];
  if (hit && Date.now() - hit.at < DISCOVER_TTL) return hit.data;
  const data = await tmdb(`discover/${media}`, params);
  // 20 pages au plus : les plus récentes.
  const kept = Object.entries(memo).filter(([, v]) => Date.now() - v.at < DISCOVER_TTL).sort((a, b) => b[1].at - a[1].at).slice(0, 19);
  store.set('films.discover', Object.fromEntries([...kept, [key, { at: Date.now(), data }]]));
  return data;
}

// Filtre « Avec / réalisé par » : d'après la filmographie exacte (rôle choisi), pas /discover?with_people
// qui compte tout crédit (producteur, remerciements…). Les dispos sont vérifiées titre par titre.
async function discoverPeople(token, params, cmp, empty) {
  const values = state.filterValues;
  const grid = $('#discover-grid');
  const lists = await Promise.all(values.people.map(async (p) => {
    const credits = await personCredits(p.id);
    return new Map(creditsFor(credits, p.role || 'any').filter((m) => m.media === values.media).map((m) => [m.id, m]));
  }));
  if (token !== discoverToken) return;
  let pool = [...lists[0].values()]
    .filter((m) => lists.every((l) => l.has(m.id)))
    .filter((m) => matchParams(m, params) && keepMovie(m, values, ctx()));
  pool = await refineKeywords(pool, values);
  if (token !== discoverToken) return;
  $('#discover-count').textContent = `Vérification des disponibilités de ${plural(pool.length, 'titre')}…`;
  await mapLimit(pool, 8, async (m) => { m._avail = availability(await providersFor(m)); });
  if (token !== discoverToken) return;
  const only = values.platforms || [];
  const shown = pool
    .filter((m) => !only.length || m._avail.mine.some((x) => only.includes(x.provider_id)))
    .filter((m) => values.where === 'all' || (values.where === 'replay' ? m._avail.mine.some(isFree) || m._avail.free.length : m._avail.mine.length))
    .sort(cmp);
  grid.innerHTML = '';
  renderGrid(grid, shown, { empty });
  const noun = values.media === 'tv' ? ['série', 'séries'] : ['film', 'films'];
  const where = { mine: `disponible${shown.length > 1 ? 's' : ''} pour toi`, replay: 'en replay ou en accès gratuit', all: 'au total' }[values.where];
  $('#discover-count').textContent = `${plural(shown.length, ...noun)} ${where}`;
  $('#discover-more').hidden = true;
}

// Filtre thèmes appliqué aux titres hors /discover (replay, filmographie).
const keywordCache = new Map();
const titleKeywords = (m) => {
  const key = keyOf(m);
  if (!keywordCache.has(key)) {
    keywordCache.set(key, tmdb(`${m.media}/${m.id}/keywords`)
      .then((d) => new Set((d.keywords || d.results || []).map((k) => k.id))).catch(() => new Set()));
  }
  return keywordCache.get(key);
};

async function refineKeywords(pool, values) {
  if (!pool.length || !values.keywords.length) return pool;
  const wanted = values.keywords.map((k) => k.id);
  const sets = await Promise.all(pool.map(titleKeywords));
  return pool.filter((_, i) => wanted.some((id) => sets[i].has(id)));
}

// ─── Recherche ───────────────────────────────────────────────────────────────

let searchToken = 0;

async function runSearch(query, { push = true } = {}) {
  const token = ++searchToken;
  headerAc?.cancel();
  $('#search-input').value = query;
  showView('search');
  window.scrollTo(0, 0);
  if (push) go({ view: 'search', q: query }, `#recherche/${encodeURIComponent(query)}`);
  $('#search-title').textContent = `« ${query} »`;
  const box = $('#search-results');
  const peopleRow = $('#search-people');
  box.innerHTML = `<div class="grid">${skeletons(12)}</div>`;
  peopleRow.innerHTML = '';
  $('#search-filter').hidden = true;
  $('#search-tools').hidden = true;
  $('#search-ask').hidden = true;
  $('#search-ask').innerHTML = '';
  // Demande en langage naturel (« thriller coréen des années 2000 sur Netflix ») : règles d'abord, IA gratuite ensuite.
  const askP = getJson(`/api/ask?${new URLSearchParams({ q: query, fast: 1 })}`).catch(() => null);
  const suggestP = getJson(`/api/suggest?${new URLSearchParams({ q: query, limit: 3 })}`).catch(() => ({}));
  try {
    const [page1, page2, people, ask, suggest] = await Promise.all([
      tmdb('search/multi', { query, include_adult: false }),
      tmdb('search/multi', { query, include_adult: false, page: 2 }).catch(() => ({ results: [] })),
      tmdb('search/person', { query, include_adult: false }).catch(() => ({ results: [] })),
      askP,
      suggestP,
    ]);
    if (token !== searchToken) return;
    renderAsk(ask, query, token);
    // Personnes : chaque mot tapé doit être un mot entier du nom (« batman » ≠ Batmanglij, Bateman), avec photo,
    // et connues sauf si on a tapé prénom et nom. Sinon les correspondances floues noient les titres.
    const words = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
    const typed = words(query);
    const named = (p) => { const name = words(p.name); return typed.every((w) => name.includes(w)); };
    const persons = people.results.filter((p) => p.profile_path && named(p) && (p.popularity >= 0.6 || typed.length > 1)).slice(0, 8);
    peopleRow.innerHTML = persons
      .map((p) => `<a class="person-card" href="#personne/${p.id}" data-person="${p.id}">
        ${p.profile_path ? `<img class="fade" src="${img(p.profile_path, 'w185')}" alt="">` : `<span class="avatar-ph">${esc(initials(p.name))}</span>`}
        <b>${esc(p.name)}</b><small>${esc(deptLabel(p.known_for_department))}</small></a>`)
      .join('');
    fadeIn(peopleRow);
    // Films et séries mélangés, dans l'ordre de pertinence TMDB.
    const titles = [...new Map([...page1.results, ...page2.results]
      .filter((r) => r.media_type === 'movie' || r.media_type === 'tv')
      .map((r) => norm(r))
      .map((m) => [keyOf(m), m])).values()].slice(0, 24);
    // Faute de frappe : les titres corrigés (index local) passent devant.
    for (const r of (suggest.items || []).filter((r) => r.media_type !== 'person').reverse()) {
      const m = norm(r);
      const i = titles.findIndex((t) => keyOf(t) === keyOf(m));
      if (i >= 0) titles.splice(i, 1);
      if (suggest.didYouMean || i >= 0) titles.unshift(m);
    }
    if (ask?.match) {
      const m = norm(ask.match, ask.match.media);
      const i = titles.findIndex((t) => keyOf(t) === keyOf(m));
      titles.unshift(i >= 0 ? titles.splice(i, 1)[0] : m);
    }
    await Promise.all(titles.map(async (m) => { m._avail = availability(await providersFor(m)); }));
    if (token !== searchToken) return;
    search = { titles, platform: null, empty: persons.length ? 'Aucun titre à ce nom. Voir les personnes ci-dessus.' : 'Aucun film ni série trouvé.', didYouMean: suggest.didYouMean };
    renderSearchFilter();
    // Une recherche repart toujours de la pertinence : un ancien tri cacherait le titre cherché.
    const tools = $('#search-tools');
    tools.hidden = titles.length < 2;
    tools.innerHTML = `<span class="spacer"></span><select class="select" aria-label="Trier par">${[['', 'Pertinence'], ...['rating', 'popular', 'new', 'old', 'title'].map((k) => [k, SORT_LABELS[k]])]
      .map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>`;
    tools.querySelector('select').onchange = (e) => { search.sort = e.target.value; renderSearchResults(); };
    renderSearchResults();
  } catch (err) {
    if (token !== searchToken) return;
    box.innerHTML = `<p class="empty error">${esc(err.message)}</p>`;
  }
}

// Recherche universelle, comme sur les box TV : une requête couvre toutes les plateformes, et les résultats
// sont rangés par ce que je peux regarder tout de suite. Les pastilles filtrent sur un de mes services.
let search = { titles: [], platform: null, empty: '' };
const platformName = (p) => p.provider_name.replace(/\s+(standard\s+)?with ads$/i, '');

function renderSearchFilter() {
  const bar = $('#search-filter');
  const counts = new Map();
  for (const m of search.titles) {
    for (const p of m._avail.mine) {
      const name = platformName(p);
      const c = counts.get(name) || { name, logo: p, n: 0 };
      c.n++;
      counts.set(name, c);
    }
  }
  bar.hidden = !counts.size;
  if (!counts.size) { bar.innerHTML = ''; return; }
  const pill = (name, label, n, logo) => {
    const on = search.platform === name;
    return `<button type="button" class="preset${on ? ' on' : ''}" data-platform="${esc(name || '')}" aria-pressed="${on}">${logo ? `<img class="logo" src="${logoSrc(logo)}" alt="">` : ''}<span>${esc(label)}</span><small>${n}</small></button>`;
  };
  bar.innerHTML = pill(null, 'Tout', search.titles.length)
    + [...counts.values()].sort((a, b) => b.n - a.n).map((c) => pill(c.name, c.name, c.n, c.logo)).join('');
  bar.onclick = (e) => {
    const btn = e.target.closest('[data-platform]');
    if (!btn) return;
    const name = btn.dataset.platform || null;
    search.platform = search.platform === name ? null : name;
    renderSearchFilter();
    renderSearchResults();
  };
}

function renderSearchResults() {
  const box = $('#search-results');
  const { platform } = search;
  const titles = sortItems(search.titles, search.sort);
  const list = platform ? titles.filter((m) => m._avail.mine.some((p) => platformName(p) === platform)) : titles;
  // Dans chaque groupe : pertinence TMDB, ou le tri choisi.
  const groups = (platform ? [['', list]] : [
    ['Sur tes abonnements', list.filter((m) => m._avail.mine.length)],
    ['Gratuit', list.filter((m) => !m._avail.mine.length && m._avail.free.length)],
    ['Ailleurs', list.filter((m) => !m._avail.mine.length && !m._avail.free.length)],
  ]).filter(([, items]) => items.length);
  box.innerHTML = search.didYouMean
    ? `<p class="did-you-mean">Tu voulais dire <button type="button" class="text-btn" data-q="${esc(search.didYouMean)}">${esc(search.didYouMean)}</button> ?</p>`
    : '';
  box.querySelector('[data-q]')?.addEventListener('click', (e) => runSearch(e.currentTarget.dataset.q));
  if (!groups.length) {
    // La carte « Ta demande » a déjà ses résultats : pas de message vide en dessous.
    if ($('#search-ask').hidden) box.insertAdjacentHTML('beforeend', `<p class="empty">${search.empty}</p>`);
    return;
  }
  // Titres de groupe toujours visibles (même seul, « Ailleurs » dit que rien n'est sur mes abos), sauf filtre plateforme.
  for (const [label, items] of groups) {
    if (label) box.insertAdjacentHTML('beforeend', `<h2 class="section-title">${label} <small>${items.length}</small></h2>`);
    const grid = document.createElement('div');
    grid.className = 'grid';
    box.append(grid);
    renderGrid(grid, items);
  }
}

// Bloc « Ta demande » : critères compris + aperçu, et « Affiner dans Découvrir » qui applique les filtres.
const askValues = (ask) => {
  const v = ask.values || {};
  const mine = new Set(myProviderIds());
  const where = v.platforms?.some((id) => !mine.has(id)) ? 'all' : 'mine';
  const genres = v.genres?.length || !ask.similarTo ? v.genres || [] : ask.similarTo.genre_ids.slice(0, 2);
  return forMedia({ ...defaultValues(), ...v, genres, where, media: v.media || ask.similarTo?.media || 'movie' });
};

async function renderAsk(ask, query, token, refined = false) {
  const box = $('#search-ask');
  if (!ask || (ask.signals < 2 && !ask.similarTo)) {
    // Les règles n'ont rien compris : l'IA gratuite (si elle tourne) a peut-être une idée.
    if (!refined && ask && state.llm && query.split(/\s+/).length >= 3) {
      getJson(`/api/ask?${new URLSearchParams({ q: query })}`).then((d) => token === searchToken && renderAsk(d, query, token, true)).catch(() => {});
    }
    return;
  }
  const values = askValues(ask);
  const engine = ask.engine && ask.engine !== 'rules' ? `Compris par l'IA (${esc(ask.engine)})` : 'Compris par les règles';
  box.hidden = false;
  box.innerHTML = `<div class="ask-head">
      <span class="eyebrow">Ta demande</span>
      <div class="ask-chips">${(ask.chips || []).map((c) => `<span class="tag static">${esc(c)}</span>`).join('')}</div>
      <span class="spacer"></span>
      <button type="button" class="btn" data-refine>${icon('sliders')}Affiner dans Découvrir</button>
    </div>
    <p class="hint">${engine}${refined ? '' : state.llm ? ' · affinage par l\'IA en cours' : ''}</p>
    <div class="grid small">${skeletons(6)}</div>`;
  box.querySelector('[data-refine]').onclick = () => {
    applyValues(values, null);
    showView('discover');
    go({ view: 'discover' }, '#discover');
    window.scrollTo(0, 0);
  };
  const grid = box.querySelector('.grid');
  try {
    let items;
    if (ask.similarTo) {
      const s = ask.similarTo;
      const d = await tmdb(`${s.media}/${s.id}/recommendations`);
      items = d.results.map((m) => norm(m, s.media)).filter((m) => keepMovie(m, values, ctx()));
    } else {
      const d = await cachedDiscover(values.media, { ...buildParams(values, ctx()), include_adult: false, page: 1 });
      items = d.results.map((m) => norm(m, values.media)).filter((m) => keepMovie(m, values, ctx()));
      // Peu de titres sur mes abonnements : on complète avec tout le catalogue (location, achat…).
      if (items.length < 6 && values.where === 'mine') {
        const all = { ...values, where: 'all' };
        const more = await cachedDiscover(all.media, { ...buildParams(all, ctx()), include_adult: false, page: 1 });
        const seen = new Set(items.map(keyOf));
        items.push(...more.results.map((m) => norm(m, all.media)).filter((m) => !seen.has(keyOf(m)) && keepMovie(m, all, ctx())));
      }
    }
    items = items.slice(0, 18);
    await Promise.all(items.map(async (m) => { m._avail = availability(await providersFor(m)); }));
    if (token !== searchToken) return;
    // Ce que je peux regarder d'abord.
    items.sort((a, b) => (b._avail.mine.length > 0) - (a._avail.mine.length > 0));
    renderGrid(grid, items.slice(0, 12), { empty: 'Rien ne correspond exactement. Affine dans Découvrir.' });
  } catch (err) {
    grid.innerHTML = `<p class="empty error">${esc(err.message)}</p>`;
  }
  // Moteur IA disponible : deuxième passe, plus fine, qui remplace la première.
  if (!refined && state.llm) {
    const better = await getJson(`/api/ask?${new URLSearchParams({ q: query })}`).catch(() => null);
    if (token === searchToken && better && better.engine !== 'rules') renderAsk(better, query, token, true);
    else if (token === searchToken) box.querySelector('.hint').textContent = engine;
  }
}

// Suggestions pendant la frappe : index local tolérant aux fautes (serveur) + TMDB, affiches et photos.
let headerAc = null;

function bindHeaderSearch() {
  headerAc = autocomplete($('#search-input'), {
    search: (query) => getJson(`/api/suggest?${new URLSearchParams({ q: query, limit: 8 })}`)
      .then((d) => [
        ...(d.didYouMean && d.didYouMean.toLowerCase() !== query.toLowerCase() ? [{ media_type: 'dym', title: d.didYouMean }] : []),
        ...(d.items || []).map((r) => (r.media_type === 'person' ? r : norm(r))),
      ]),
    render: (r) => (r.media_type === 'dym' ? `<span class="ac-img">${icon('search')}</span><span><small>Tu voulais dire</small><b>${esc(r.title)}</b></span>` : r.media_type === 'person' ? personRow(r) : `
      ${r.poster_path ? `<img class="ac-img" src="${img(r.poster_path, 'w92')}" alt="">` : `<span class="ac-img">${icon('film')}</span>`}
      <span><b>${esc(r.title)}</b><small>${kindLabel(r.media)}${r.release_date ? ` · ${year(r.release_date)}` : ''}${r.vote_count ? ` · ${icon('star', 'star')}${note(r.vote_average)}` : ''}</small></span>`),
    pick: (r) => {
      $('#search-input').blur();
      if (r.media_type === 'dym') runSearch(r.title);
      else if (r.media_type === 'person') openPerson(r.id);
      else openTitle(r.media, r.id);
    },
  });
}

// ─── Personne (réalisateur, acteur…) ─────────────────────────────────────────

// Filmographie complète (films + séries). Talk-shows, JT et télé-réalité écartés : on y apparaît « dans son propre rôle ».
const creditsCache = new Map();
function personCredits(id) {
  if (!creditsCache.has(id)) {
    const clean = (list = []) => list
      .filter((m) => m.media_type === 'movie' || m.media_type === 'tv')
      .map((m) => norm(m, m.media_type))
      .filter((m) => !(m.genre_ids || []).some((g) => TV_JUNK.includes(g)));
    creditsCache.set(id, tmdb(`person/${id}/combined_credits`)
      .then((d) => ({ cast: clean(d.cast), crew: clean(d.crew) }))
      .catch((err) => { creditsCache.delete(id); throw err; }));
  }
  return creditsCache.get(id);
}

const JOBS = {
  Director: 'Réalisation', Screenplay: 'Scénario', Writer: 'Scénario', Story: 'Histoire', Novel: 'Roman', Producer: 'Production',
  'Executive Producer': 'Prod. exécutive', 'Original Music Composer': 'Musique', 'Director of Photography': 'Image', Editor: 'Montage',
  Creator: 'Création',
};
const SELF = /\b(self|himself|herself|themselves|narrator|host|lui-même|elle-même|narrateur|présentateur)\b/i;
// Onglets de filmographie : [clé, libellé, sélection des crédits].
const ROLES = [
  ['act', 'Interprétation', (c) => c.cast.filter((m) => !SELF.test(m.character || ''))],
  ['dir', 'Réalisation', (c) => c.crew.filter((m) => m.job === 'Director')],
  ['write', 'Scénario', (c) => c.crew.filter((m) => m.department === 'Writing')],
  ['prod', 'Production', (c) => c.crew.filter((m) => m.department === 'Production')],
  ['music', 'Musique', (c) => c.crew.filter((m) => m.department === 'Sound')],
  ['photo', 'Image', (c) => c.crew.filter((m) => m.job === 'Director of Photography')],
  ['edit', 'Montage', (c) => c.crew.filter((m) => m.department === 'Editing')],
];
const ROLE_SELECT = Object.fromEntries(ROLES.map(([key, , select]) => [key, select]));
// « Tous rôles » : vrai travail sur le titre (pas les remerciements, cascades, « dans son propre rôle »…).
ROLE_SELECT.any = (c) => [...ROLE_SELECT.act(c), ...c.crew.filter((m) => m.department !== 'Crew')];

// Titres d'une personne pour un rôle, un par titre avec tous ses personnages/postes dans `_role`.
function creditsFor(credits, role) {
  const byKey = new Map();
  for (const m of (ROLE_SELECT[role] || ROLE_SELECT.any)(credits)) {
    const part = m.character
      ? `${m.character}${m.media === 'tv' && m.episode_count ? ` · ${m.episode_count} ép.` : ''}`
      : JOBS[m.job] || m.job || '';
    const key = keyOf(m);
    const e = byKey.get(key) || byKey.set(key, { ...m, roles: [] }).get(key);
    if (part && !e.roles.includes(part)) e.roles.push(part);
  }
  return [...byKey.values()].map(({ roles, ...m }) => ({ ...m, _role: roles.join(', ') }));
}

const PERSON_SORTS = [
  ['best', 'Incontournables'], ['new', 'Plus récents'], ['old', 'Plus anciens'], ['rating', 'Mieux notés'], ['popularity', 'Populaires'],
];
const MEDIA_TABS = [['all', 'Tout'], ['movie', 'Films'], ['tv', 'Séries']];

const personState = { id: null, role: null, media: 'all', sort: 'best', onlyMine: false };
let personToken = 0;

// Titres de la personne inclus dans mes abonnements / replay (clés 'movie:id' / 'tv:id').
//   Films : une requête discover au lieu d'une par film. Séries : pas de with_people côté TMDB → dispo série par série.
async function personAvailable(id, credits) {
  const keys = new Set();
  const providers = ctx().providers;
  if (!providers.length) return keys;
  const movies = (async () => {
    for (let page = 1; page <= 5; page++) {
      const d = await tmdb('discover/movie', {
        with_people: id, with_watch_providers: providers.join('|'), with_watch_monetization_types: 'flatrate|free|ads', page,
      });
      d.results.forEach((m) => keys.add(`movie:${m.id}`));
      if (page >= d.total_pages) break;
    }
  })().catch(() => {});
  const shows = creditsFor(credits, 'any').filter((m) => m.media === 'tv')
    .sort((a, b) => (b.vote_count || 0) - (a.vote_count || 0)).slice(0, 80);
  await Promise.all([movies, mapLimit(shows, 10, async (m) => {
    if (availability(await providersFor(m)).mine.length) keys.add(keyOf(m));
  })]);
  return keys;
}

async function openPerson(id, { push = true } = {}) {
  const token = ++personToken;
  if ($('#modal').open) $('#modal').close();
  if (push) go({ view: 'person', id }, `#personne/${id}`);
  showView('person');
  window.scrollTo(0, 0);
  const box = $('#person-body');
  if (personState.id !== id) Object.assign(personState, { id, role: null, media: 'all', onlyMine: false, sort: 'best' });
  box.innerHTML = `<div class="person-head"><div class="sk person-photo"></div><div class="person-info"><div class="sk sk-title"></div><div class="sk sk-line"></div><div class="sk sk-line short"></div></div></div>
    <div class="grid">${skeletons(12)}</div>`;
  try {
    const [p, credits] = await Promise.all([
      tmdb(`person/${id}`, { append_to_response: 'external_ids' }),
      personCredits(id),
    ]);
    const available = await personAvailable(id, credits).catch(() => new Set());
    if (!p.biography) p.biography = (await tmdb(`person/${id}`, { language: 'en-US' }).catch(() => ({}))).biography || '';
    if (token !== personToken) return;
    renderPerson(p, credits, available);
  } catch (err) {
    if (token !== personToken) return;
    box.innerHTML = `<p class="empty error">${esc(err.message)}</p>`;
  }
}

function renderPerson(p, credits, available) {
  const box = $('#person-body');
  const tabs = ROLES.map(([key, label]) => ({ key, label, titles: creditsFor(credits, key) })).filter((t) => t.titles.length);
  if (!tabs.length) { box.innerHTML = '<p class="empty">Aucun film ni série connu.</p>'; return; }
  // Plusieurs métiers : onglet « Tous rôles » en tête (utilisé par « Tout ce qui est dispo chez moi »).
  if (tabs.length > 1) tabs.unshift({ key: 'any', label: 'Tous rôles', titles: creditsFor(credits, 'any') });
  const preferred = personState.role || DEPT_TAB[p.known_for_department];
  const tab = tabs.find((t) => t.key === preferred) || tabs.reduce((a, b) => (b.titles.length > a.titles.length ? b : a));
  personState.role = tab.key;
  const mediaCount = { all: tab.titles.length, movie: tab.titles.filter((m) => m.media === 'movie').length };
  mediaCount.tv = mediaCount.all - mediaCount.movie;
  if (!mediaCount[personState.media]) personState.media = 'all';

  const isAvail = (m) => available.has(keyOf(m)) || (state.replay.has(keyOf(m)) && replayMine(state.replay.get(keyOf(m))));
  const score = (m) => ((m.vote_average || 0) * (m.vote_count || 0) + 6 * 50) / ((m.vote_count || 0) + 50); // note bayésienne
  const cameo = (m) => m.media === 'tv' && m.episode_count > 0 && m.episode_count < 3; // apparition dans 1-2 épisodes
  const sorts = {
    best: (a, b) => isAvail(b) - isAvail(a) || cameo(a) - cameo(b) || score(b) - score(a),
    new: (a, b) => (b.release_date || '9999').localeCompare(a.release_date || '9999'),
    old: (a, b) => (a.release_date || '9999').localeCompare(b.release_date || '9999'),
    rating: (a, b) => score(b) - score(a),
    popularity: (a, b) => (b.popularity || 0) - (a.popularity || 0),
  };
  const all = tab.titles.filter((m) => personState.media === 'all' || m.media === personState.media);
  const availCount = all.filter(isAvail).length;
  const shown = all.filter((m) => !personState.onlyMine || isAvail(m)).sort(sorts[personState.sort]);
  const everything = tabs[0].key === 'any' ? tabs[0].titles : tab.titles;
  const totalAvail = everything.filter(isAvail).length;
  const allMine = personState.onlyMine && personState.media === 'all' && personState.role === tabs[0].key;

  const life = [
    p.birthday && `${p.gender === 1 ? 'Née' : 'Né'} le ${new Date(p.birthday).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}`,
    p.place_of_birth && `à ${p.place_of_birth}`,
    p.deathday && `— ${p.gender === 1 ? 'morte' : 'mort'} le ${new Date(p.deathday).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}`,
    p.birthday && `(${Math.floor(((p.deathday ? new Date(p.deathday) : new Date()) - new Date(p.birthday)) / 31557600000)} ans)`,
  ].filter(Boolean).join(' ');
  const q = encodeURIComponent(p.name);
  const followed = (state.settings.follows || []).find((x) => x.id === p.id);
  const upcoming = tab.titles.filter((m) => m.release_date && m.release_date > isoDay(0))
    .sort((x, y) => x.release_date.localeCompare(y.release_date)).slice(0, 4);

  // Explorer sa filmographie (rôle affiché) : films vus, et le meilleur à voir ensuite (dispo chez moi de préférence).
  const f = filmography(tab.titles, { isSeen: (m) => Boolean(state.library[keyOf(m)]?.seen), isAvail, score, today: isoDay(0) });
  const progress = f.total < 3 || !f.seen && !f.next ? '' : `<div class="person-progress">
      <p class="pp-head"><b>${f.seen === f.total ? `Tu as vu ses ${f.total} films` : f.seen ? `Tu as vu ${f.seen} de ses ${f.total} films` : `Tu n'as vu aucun de ses ${f.total} films`}</b>${tab.key !== 'any' ? `<span>${esc(tab.label)}</span>` : ''}</p>
      <div class="saga-bar" role="progressbar" aria-label="Films vus" aria-valuemin="0" aria-valuemax="${f.total}" aria-valuenow="${f.seen}"><span style="width:${(f.seen / f.total) * 100}%"></span></div>
      ${f.next ? `<p class="pp-next">${f.seen ? 'Par où continuer' : 'Par où commencer'} : <button type="button" class="link" data-open="${f.next.id}">${esc(f.next.title)}</button>${f.next.release_date ? ` (${year(f.next.release_date)})` : ''}${f.nextAvail ? '<span class="sep" aria-hidden="true">·</span>dispo chez toi' : ''}</p>` : ''}
    </div>`;

  box.innerHTML = `
    <button type="button" class="back">${icon('chevron-left')}Retour</button>
    <header class="person-head">
      ${p.profile_path ? `<img class="person-photo fade" src="${img(p.profile_path, 'h632')}" alt="">` : `<div class="person-photo avatar-ph">${esc(initials(p.name))}</div>`}
      <div class="person-info">
        ${p.known_for_department ? `<p class="eyebrow">${esc(deptLabel(p.known_for_department))}</p>` : ''}
        <h1>${esc(p.name)}</h1>
        ${life ? `<p class="muted">${esc(life)}</p>` : ''}
        ${p.biography ? `<p class="bio clamp">${esc(p.biography)}</p><button type="button" class="linkish bio-more">Lire la suite</button>` : ''}
        ${progress}
        ${upcoming.length ? `<p class="pp-next upcoming">À venir : ${upcoming.map((m) => `<button type="button" class="link" data-open-media="${m.media}" data-open-id="${m.id}">${esc(m.title)}</button> (${longDay(m.release_date)})`).join(', ')}</p>` : ''}
        <div class="person-actions">
          <button type="button" class="btn primary all-mine" ${totalAvail ? '' : 'disabled'} aria-pressed="${allMine}">${icon('check')}${totalAvail ? `Tout ce qui est dispo chez moi · ${totalAvail}` : 'Rien de dispo chez moi'}</button>
          <button type="button" class="btn use-filter">${icon('sliders')}Filtrer dans Découvrir</button>
          <button type="button" class="btn follow-person" aria-pressed="${Boolean(followed)}" title="Alerte pour ses nouveaux projets, ses sorties en salle et ses titres qui arrivent sur tes abonnements">${icon(followed ? 'check' : 'bell')}${followed ? 'Suivi' : 'Suivre'}</button>
          <nav class="ext-links" aria-label="Liens externes">
            ${p.external_ids?.imdb_id ? `<a target="_blank" rel="noopener" href="https://www.imdb.com/name/${esc(p.external_ids.imdb_id)}">IMDb${icon('arrow-up-right')}</a>` : ''}
            <a target="_blank" rel="noopener" href="https://fr.wikipedia.org/w/index.php?search=${q}">Wikipédia${icon('arrow-up-right')}</a>
            <a target="_blank" rel="noopener" href="https://letterboxd.com/search/cast-crew/${q}/">Letterboxd${icon('arrow-up-right')}</a>
            <a target="_blank" rel="noopener" href="https://www.themoviedb.org/person/${p.id}">TMDB${icon('arrow-up-right')}</a>
          </nav>
        </div>
      </div>
    </header>
    <div class="person-bar">
      <div class="seg" role="group" aria-label="Rôle">${tabs.map((t) => `<button type="button" data-role="${t.key}" class="${t.key === tab.key ? 'active' : ''}" aria-pressed="${t.key === tab.key}">${esc(t.label)}<small>${t.titles.length}</small></button>`).join('')}</div>
      ${mediaCount.movie && mediaCount.tv ? `<div class="seg" role="group" aria-label="Type">${MEDIA_TABS.map(([k, l]) => `<button type="button" data-media="${k}" class="${k === personState.media ? 'active' : ''}" aria-pressed="${k === personState.media}">${l}<small>${mediaCount[k]}</small></button>`).join('')}</div>` : ''}
      <label class="switch-row compact"><span>Dispo pour moi<small>${availCount}</small></span><input type="checkbox" class="switch only-mine" ${personState.onlyMine ? 'checked' : ''}></label>
      <select class="select person-sort" aria-label="Trier">${PERSON_SORTS.map(([k, l]) => `<option value="${k}" ${k === personState.sort ? 'selected' : ''}>${l}</option>`).join('')}</select>
    </div>
    <div class="grid" id="person-grid"></div>`;

  fadeIn(box);
  renderGrid($('#person-grid'), shown, { empty: personState.onlyMine ? 'Aucun de ses titres n\'est inclus dans tes abonnements en ce moment.' : 'Aucun titre.' });
  const rerender = () => renderPerson(p, credits, available);
  box.querySelector('.back').onclick = goBack;
  box.querySelector('.pp-next [data-open]')?.addEventListener('click', (e) => openTitle('movie', Number(e.currentTarget.dataset.open)));
  box.querySelectorAll('.upcoming [data-open-id]').forEach((b) => { b.onclick = () => openTitle(b.dataset.openMedia, Number(b.dataset.openId)); });
  // Suivre : métier de l'onglet affiché (sauf « Tous rôles » choisi exprès), surveillé par les alertes du serveur.
  box.querySelector('.follow-person').onclick = () => {
    const list = state.settings.follows || [];
    if (followed) {
      state.settings.follows = list.filter((x) => x.id !== p.id);
      toast(`Tu ne suis plus ${p.name}`);
    } else {
      state.settings.follows = [...list, { id: p.id, name: p.name, profile_path: p.profile_path || null, role: tab.key }];
      toast(`Tu suis ${p.name}${tab.key !== 'any' ? ` (${tab.label.toLowerCase()})` : ''} : nouveaux projets, sorties en salle, arrivées sur tes abos`);
      setTimeout(() => fetch('/api/alerts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"check":true}' }).catch(() => {}), 1500);
    }
    saveSettings();
    rerender();
  };
  const bio = box.querySelector('.bio');
  const bioMore = box.querySelector('.bio-more');
  if (bio && bio.scrollHeight <= bio.clientHeight + 1) bioMore.hidden = true;
  bioMore?.addEventListener('click', () => {
    bio.classList.toggle('clamp');
    bioMore.textContent = bio.classList.contains('clamp') ? 'Lire la suite' : 'Réduire';
  });
  box.querySelectorAll('[data-role]').forEach((b) => { b.onclick = () => { personState.role = b.dataset.role; rerender(); }; });
  box.querySelectorAll('[data-media]').forEach((b) => { b.onclick = () => { personState.media = b.dataset.media; rerender(); }; });
  box.querySelector('.only-mine').onchange = (e) => { personState.onlyMine = e.target.checked; rerender(); };
  box.querySelector('.all-mine').onclick = () => {
    Object.assign(personState, allMine ? { onlyMine: false } : { role: tabs[0].key, media: 'all', onlyMine: true, sort: 'best' });
    rerender();
    $('#person-grid').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  };
  box.querySelector('.person-sort').onchange = (e) => { personState.sort = e.target.value; rerender(); };
  box.querySelector('.use-filter').onclick = () => {
    // Filmographie entière, dans le rôle affiché : on lève les seuils de note/notoriété et les exclusions.
    const media = personState.media === 'tv' ? 'tv' : 'movie';
    const person = { id: p.id, name: p.name, profile_path: p.profile_path, role: personState.role };
    applyValues({ ...defaultValues(), where: state.filterValues.where, media, people: [person], minRating: 0, minVotes: 0, excludeGenres: [] }, null);
    showView('discover');
    go({ view: 'discover' }, '#discover');
  };
}

// ─── Pour toi ────────────────────────────────────────────────────────────────

let foryouGenre = null;
let foryouMedia = 'all';
let foryouCache = null; // { key, movies: Promise<titres dispo sur mes abonnements> }
let foryouToken = 0;

// Recommandations TMDB des films aimés de chaque spectateur, mélangées par taste.js (blend), gardées si dispo sur mes abonnements.
const FORYOU_OK = (m) => !(m.genre_ids || []).some((g) => TV_JUNK.includes(g))
  && (m.vote_count || 0) >= (m.media === 'tv' ? 60 : 300) && (m.vote_average || 0) >= 6.5;
const directorsOf = (d, media) => (media === 'tv' ? (d.created_by || []).map((c) => c.name)
  : (d.credits?.crew || []).filter((c) => c.job === 'Director').map((c) => c.name)).slice(0, 3);
// Caractéristiques des titres (langue, réalisateurs, acteurs, mots-clés, durée) : cherchées une fois, gardées dans le navigateur.
const FEATS_MAX = 3000;
const feats = store.get('films.feats') || {}; // clé → { original_language, directors, cast, keywords, runtime }
const saveFeats = debounce(() => {
  const keys = Object.keys(feats);
  keys.slice(0, Math.max(0, keys.length - FEATS_MAX)).forEach((k) => delete feats[k]);
  store.set('films.feats', feats);
}, 2000);
const featsFrom = (d, media) => ({
  original_language: d.original_language,
  directors: directorsOf(d, media),
  cast: ((media === 'tv' && d.aggregate_credits?.cast) || d.credits?.cast || []).slice(0, 4).map((c) => c.name),
  keywords: (d.keywords?.keywords || d.keywords?.results || []).slice(0, 10).map((k) => k.id),
  runtime: d.runtime || d.episode_run_time?.[0] || null,
});
function rememberFeats(m, d) {
  const key = keyOf(m);
  delete feats[key]; // réinséré en dernier : les plus anciens partent d'abord
  feats[key] = featsFrom(d, m.media || 'movie');
  saveFeats();
  return feats[key];
}
const tasteDetails = new Map(); // clé → Promise<caractéristiques>
const detailOf = (m) => {
  const key = keyOf(m);
  if (feats[key]?.cast) return Promise.resolve(feats[key]);
  if (!tasteDetails.has(key)) {
    tasteDetails.set(key, tmdb(`${m.media || 'movie'}/${m.id}`, { append_to_response: 'credits,keywords' })
      .then((d) => rememberFeats(m, d)).catch(() => ({})));
  }
  return tasteDetails.get(key);
};
// « Thriller, un genre que tu aimes », « Les années 90… ».
const reasonLabel = (dim, v) => (dim === 'genre' ? state.genreNames[v] || ''
  : dim === 'decade' ? (Number(v) >= 2000 ? String(v) : String(v).slice(2)) : String(v));
const recsCache = new Map(); // clé → Promise<[titres]>
const recsOf = (s) => {
  if (!recsCache.has(s.key)) {
    recsCache.set(s.key, tmdb(`${s.media}/${s.id}/recommendations`).then((d) => d.results.map((r) => norm(r, s.media))).catch(() => []));
  }
  return recsCache.get(s.key);
};

// Candidats : recommandations TMDB des titres aimés (et des envies récentes), plus les titres populaires de mes genres
// préférés sur mes abonnements, plus un genre peu exploré (découvertes). Classement : taste.js (blend), puis diversify.
async function computeForYou(members) {
  const seeds = members.map((p) => seedsOf(p.lib, { signals: p.signals }));
  const all = [...new Map(seeds.flatMap((s) => [...s.pos, ...s.neg]).map((s) => [s.key, s])).values()];
  const recs = {};
  const details = { ...feats };
  // Titres notés ou signalés dont on ne connaît pas encore les acteurs, mots-clés… (les plus récents) : de quoi apprendre.
  const learnable = [
    ...Object.entries(state.library).filter(([, e]) => weightOf(e) || e.watchlist).map(([k, e]) => [k, e, e.updatedAt || e.seenAt || 0]),
    ...Object.entries(state.signals).filter(([, x]) => x.pass || x.trailer || x.watched).map(([k, x]) => [k, x, x.at || 0]),
  ].filter(([k, x]) => x.id && !feats[k]?.cast).sort((a, b) => b[2] - a[2]);
  const toDetail = new Map([...seeds.flatMap((s) => s.pos).map((s) => [s.key, s]), ...learnable.slice(0, 30).map(([k, x]) => [k, x])]);
  await Promise.all([
    mapLimit(all, 8, async (s) => { recs[s.key] = await recsOf(s); }),
    mapLimit([...toDetail.entries()], 8, async ([k, m]) => { details[k] = await detailOf(m); }),
  ]);

  const extra = [];
  const me = members.find((p) => p.id === ME);
  const mine = myProviderIds().filter((id) => id > 0);
  if (me && mine.length && hasSignal(me.lib, me.signals)) {
    const prof = learn(me.lib, { signals: me.signals, details });
    const pool = Object.values(GENRES).filter((g) => !TV_JUNK.includes(g) && g !== GENRES.telefilm);
    const jobs = [...topGenres(prof, { limit: 2 }).map((g) => [g, false]), ...exploreGenres(prof, pool, { limit: 1 }).map((g) => [g, true])]
      .flatMap(([g, explore]) => ['movie', 'tv'].map((media) => [g, explore, media]));
    await mapLimit(jobs, 6, async ([g, explore, media]) => {
      const ids = media === 'tv' ? convertGenres([g], 'tv', state.genreIds.tv) : [g];
      if (!ids.length) return;
      const d = await cachedDiscover(media, {
        with_genres: ids.join('|'), with_watch_providers: mine.join('|'), watch_region: state.region, sort_by: 'popularity.desc',
        'vote_count.gte': media === 'tv' ? 150 : 300, 'vote_average.gte': 6.8,
      }).catch(() => ({ results: [] }));
      for (const r of d.results || []) extra.push(explore ? { ...norm(r, media), _explore: true } : norm(r, media));
    });
  }

  // Caractéristiques des meilleurs candidats, puis classement final.
  const first = blend({ members, recs, details, accept: FORYOU_OK, extra }).slice(0, 60);
  await mapLimit(first, 8, async (x) => { details[keyOf(x.movie)] = await detailOf(x.movie); });
  const ranked = blend({ members, recs, details, accept: FORYOU_OK, extra });
  const picked = [...ranked.filter((x) => !x.explore).slice(0, 90), ...ranked.filter((x) => x.explore).slice(0, 15)];
  await mapLimit(picked, 12, async (x) => { x.movie._avail = availability(await providersFor(x.movie)); });
  return diversify(picked.filter((x) => x.movie._avail.mine.length), { details })
    .map((x) => ({ ...x.movie, _why: explain(x, members, reasonLabel) }));
}

// Mêmes résultats pour la page Pour toi et le Zapping « Pour toi » (recalculés quand mes goûts changent).
const forYouKey = (members) => members.map((p) => (p.id === ME ? `me:${tasteVersion}:${Math.floor(quietSignals / 5)}`
  : `${p.id}:${Object.keys(p.lib).length}:${(({ pos, neg }) => [...pos, ...neg].map((s) => s.key + s.w).join(','))(seedsOf(p.lib))}`)).join('|')
  + '|' + myProviderIds().join(',');
function forYouMovies(members = watchers()) {
  const key = forYouKey(members);
  if (foryouCache?.key !== key) {
    const movies = computeForYou(members);
    foryouCache = { key, movies };
    movies.catch(() => { if (foryouCache?.movies === movies) foryouCache = null; });
  }
  return foryouCache.movies;
}

// « Pas pour moi » : écarté de Pour toi et du Zapping, et ses caractéristiques comptent comme un avis négatif léger.
function passTitle(m, el) {
  signal(m, 'pass', 1);
  el?.remove();
  toast(`${m.title} : on t'en proposera moins comme ça.`, {
    label: 'Annuler',
    run: () => { unsignal(m, 'pass'); if (currentView === 'foryou') renderForYou(); },
  });
}

// ─── Ce soir : trois questions, un film (et deux autres idées) ──────────────

const tonight = { answers: null, pool: [], at: 0, token: 0 };

function openTonight() {
  const dlg = $('#tonight');
  if (!dlg.open) dlg.showModal();
  tonightAsk();
}

function tonightAsk() {
  const body = $('#tonight-body');
  const saved = tonight.answers || state.settings.tonight || { duration: '125', mood: '', who: 'seul' };
  const whoOpts = tonightWho();
  const a = { ...saved, who: tonightDefaultWho(saved.who, whoOpts) };
  const opts = { ...TONIGHT, who: whoOpts };
  const group = (key, title) => `<fieldset class="tn-q"><legend>${title}</legend><div class="pills" role="group">${opts[key]
    .map(([v, l]) => `<button type="button" class="pill${a[key] === v ? ' on' : ''}" data-k="${key}" data-v="${v}" aria-pressed="${a[key] === v}">${esc(l)}</button>`).join('')}</div></fieldset>`;
  body.innerHTML = `<header class="sheet-head"><h2>Ce soir</h2><p>Trois réponses, un film disponible sur tes abonnements.</p></header>
    ${group('duration', 'Combien de temps ?')}${group('mood', 'Envie de…')}${group('who', 'Avec qui ?')}
    <div class="sheet-foot"><button type="button" class="btn primary block tn-go">Trouver mon film</button></div>`;
  const pick = { ...a };
  body.onclick = (e) => {
    const b = e.target.closest('[data-k]');
    if (!b) return;
    pick[b.dataset.k] = b.dataset.v;
    b.parentElement.querySelectorAll('.pill').forEach((x) => { const on = x === b; x.classList.toggle('on', on); x.setAttribute('aria-pressed', on); });
  };
  body.querySelector('.tn-go').onclick = () => {
    tonight.answers = pick;
    state.settings.tonight = pick;
    saveSettings();
    tonightSearch();
  };
}

// « Avec qui ? » : mes proches (profils) remplacent « À deux » ; « Tous ensemble » si plusieurs regardent.
function tonightWho() {
  const list = peopleList();
  if (!list.length) return TONIGHT.who;
  return [['seul', 'Seul'], ...list.map((p) => [`p:${p.id}`, `Avec ${p.name}`]), ...(watcherIds().length > 1 ? [['groupe', 'Tous ensemble']] : []),
    ...TONIGHT.who.filter(([v]) => v !== 'seul' && v !== 'deux')];
}
// Par défaut : les spectateurs actifs (« Qui regarde ? »), sinon la dernière réponse si elle existe encore.
function tonightDefaultWho(prev, opts) {
  const ids = watcherIds();
  if (ids.length > 1) return 'groupe';
  if (ids.length === 1) return `p:${ids[0]}`;
  return opts.some(([v]) => v === prev) ? prev : 'seul';
}
function tonightMembers(who) {
  if (who === 'groupe') return watchers();
  const p = who.startsWith('p:') && state.people[who.slice(2)];
  return p ? [meMember(), asMember(p)] : [meMember()];
}

async function tonightSearch() {
  const body = $('#tonight-body');
  const t = ++tonight.token;
  body.onclick = null;
  body.innerHTML = '<div class="tn-loading"><div class="sk tn-sk-hero"></div><div class="sk sk-title"></div><div class="sk sk-line"></div></div>';
  const who = tonight.answers.who || 'seul';
  const together = who === 'groupe' || who.startsWith('p:');
  const params = tonightParams({ ...tonight.answers, who: together ? 'deux' : who }, myProviderIds(), state.region);
  const pages = await Promise.all([1, 2, 3].map((page) => tmdb('discover/movie', { ...params, page }).catch(() => ({ results: [] }))));
  if (t !== tonight.token) return;
  const members = tonightMembers(who);
  const skip = (m) => seenByAny(members, keyOf(m));
  const all = [...new Map(pages.flatMap((d) => d.results || []).map((m) => [m.id, norm(m, 'movie')])).values()];
  tonight.pool = tonightOrder(all.filter((m) => !skip(m) && tonightFits(m, tonight.answers)), Math.random, quickScorer(members, feats));
  tonight.at = 0;
  if (!tonight.pool.length) return tonightSearchEmpty();
  tonightShow();
}

function tonightSearchEmpty() {
  const body = $('#tonight-body');
  body.innerHTML = `<header class="sheet-head"><h2>Ce soir</h2></header>
    <p class="empty">Rien sur tes abonnements avec ces critères${myProviderIds().length ? '' : ' (aucun abonnement coché dans les Réglages)'}. Essaie une autre envie ou une durée plus longue.</p>
    <div class="sheet-foot"><button type="button" class="btn block tn-back">Modifier mes réponses</button></div>`;
  body.querySelector('.tn-back').onclick = tonightAsk;
}

async function tonightShow() {
  const body = $('#tonight-body');
  const t = ++tonight.token;
  // Après un tour complet, on repart du début.
  if (tonight.at >= tonight.pool.length) tonight.at = 0;
  // Trois films dont la durée réelle (fiche détaillée) respecte la réponse ; les autres sortent de la sélection.
  const picks = [];
  const bad = new Set();
  let i = tonight.at;
  while (picks.length < 3 && i < tonight.at + tonight.pool.length) {
    const batch = tonight.pool.slice(i % tonight.pool.length).concat(tonight.pool).slice(0, Math.min(3 - picks.length, tonight.at + tonight.pool.length - i));
    i += batch.length;
    const fulls = await Promise.all(batch.map((m) => tmdb(`movie/${m.id}`).catch(() => ({}))));
    batch.forEach((m, k) => {
      if (picks.some((p) => p.m === m)) return;
      if (tonightFits(m, tonight.answers, fulls[k].runtime)) picks.push({ m, full: fulls[k] });
      else bad.add(m.id);
    });
  }
  if (t !== tonight.token) return;
  if (bad.size) {
    tonight.pool = tonight.pool.filter((m) => !bad.has(m.id));
    tonight.at = Math.max(0, tonight.pool.indexOf(picks[0]?.m));
  }
  if (!picks.length) { tonight.pool = []; return tonightSearchEmpty(); }
  tonight.shown = picks.length;
  const [{ m: main, full }, ...rest] = picks;
  const alts = rest.map((p) => p.m);
  const prov = await providersFor(main);
  if (t !== tonight.token) return;
  const a = availability(prov);
  const where = a.mine[0];
  const minutes = full.runtime || 0;
  const meta = [year(main.release_date), minutes ? runtime(minutes) : '', (full.genres || []).slice(0, 2).map((g) => g.name).join(', '),
    main.vote_count ? `${icon('star', 'star')}${note(main.vote_average)}` : ''].filter(Boolean);
  const backdrop = full.backdrop_path || main.backdrop_path;
  body.innerHTML = `<p class="tn-kicker">Ce soir, regarde</p>
    <div class="tn-pick">
      ${backdrop ? `<img class="tn-backdrop fade" src="${img(backdrop, 'w780')}" alt="">` : ''}
      <h2 class="tn-title">${esc(main.title)}</h2>
      <p class="tn-meta">${meta.join('<span class="sep" aria-hidden="true">·</span>')}${minutes ? `<span class="sep" aria-hidden="true">·</span><span class="ends" data-runtime="${minutes}" title="Si tu le lances maintenant">Fini à ${endAt(new Date(), minutes)}</span>` : ''}</p>
      ${full.tagline ? `<p class="tn-tagline">${esc(full.tagline)}</p>` : ''}
      <p class="tn-overview">${esc(full.overview || main.overview || '')}</p>
      <div class="tn-actions">
        ${where ? `<a class="btn primary" target="_blank" rel="noopener" href="${esc(watchUrl(where, main, a.link))}" data-wk="${watchRef(main)}" data-prov="${esc(cleanName(viaOf(where) === 'canal' ? 'Canal+' : where.provider_name))}">${icon('play')}Regarder sur ${esc(cleanName(viaOf(where) === 'canal' ? 'Canal+' : where.provider_name))}</a>` : ''}
        <button type="button" class="btn tn-open">Voir la fiche</button>
        <button type="button" class="btn tn-next">${icon('shuffle')}Autre proposition</button>
      </div>
    </div>
    ${alts.length ? `<h3 class="section-title tn-alt-title">Ou bien</h3><div class="grid small tn-alts"></div>` : ''}
    <button type="button" class="link tn-back">Modifier mes réponses</button>`;
  const bd = body.querySelector('.tn-backdrop');
  if (bd) bd.onload = () => bd.classList.add('in');
  const openFiche = (m) => { $('#tonight').close(); openTitle('movie', m.id); };
  body.querySelector('.tn-open').onclick = () => openFiche(main);
  body.querySelector('.tn-next').onclick = () => { tonight.at += tonight.shown; tonightShow(); };
  body.querySelector('.tn-back').onclick = tonightAsk;
  if (alts.length) {
    const grid = body.querySelector('.tn-alts');
    renderGrid(grid, alts);
    // Carte cliquée : la fiche s'ouvre, le dialogue se ferme.
    grid.addEventListener('click', (e) => { if (e.target.closest('.card') && !e.target.closest('button')) $('#tonight').close(); }, true);
  }
  tickEnds(body);
  body.scrollTop = 0;
}

// Fichier .ics proposé au téléchargement (l'agenda du système l'ouvre).
function downloadIcs(ics, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([ics], { type: 'text/calendar;charset=utf-8' }));
  a.download = `${name.replace(/[\\/:*?"<>|]+/g, '').slice(0, 80)}.ics`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

// ─── Festival à la maison : un thème, un film par soir ──────────────────────

const festival = { token: 0, plan: null };

function openFestival() {
  const dlg = $('#festival');
  if (!dlg.open) dlg.showModal();
  festivalAsk();
}

function festivalAsk() {
  const body = $('#festival-body');
  const saved = state.settings.festival || {};
  const pick = { theme: saved.theme || FESTIVALS[0].id, nights: saved.nights || '5', time: saved.time || '21:00', day: isoDay(0) };
  const pills = (key, opts) => `<div class="pills" role="group">${opts.map(([v, l, t]) => `<button type="button" class="pill${pick[key] === v ? ' on' : ''}" data-k="${key}" data-v="${v}" aria-pressed="${pick[key] === v}"${t ? ` title="${esc(t)}"` : ''}>${esc(l)}</button>`).join('')}</div>`;
  body.innerHTML = `<header class="sheet-head"><h2>Festival à la maison</h2><p>Un thème, un film par soir, tous sur tes abonnements.</p></header>
    <fieldset class="tn-q"><legend>Thème</legend>${pills('theme', FESTIVALS.map((f) => [f.id, f.label, f.desc]))}</fieldset>
    <fieldset class="tn-q"><legend>Combien de soirs ?</legend>${pills('nights', [['3', '3 soirs'], ['5', '5 soirs'], ['7', 'Une semaine']])}</fieldset>
    <fieldset class="tn-q fest-when"><legend>À partir de</legend>
      <input type="date" class="fest-date" value="${pick.day}" min="${isoDay(0)}" aria-label="Premier soir">
      <input type="time" class="fest-hour" value="${pick.time}" step="900" aria-label="Heure">
    </fieldset>
    <div class="sheet-foot"><button type="button" class="btn primary block fest-go">Composer le programme</button></div>`;
  body.onclick = (e) => {
    const b = e.target.closest('[data-k]');
    if (!b) return;
    pick[b.dataset.k] = b.dataset.v;
    b.parentElement.querySelectorAll('.pill').forEach((x) => { const on = x === b; x.classList.toggle('on', on); x.setAttribute('aria-pressed', on); });
  };
  body.querySelector('.fest-go').onclick = () => {
    pick.day = body.querySelector('.fest-date').value || isoDay(0);
    pick.time = body.querySelector('.fest-hour').value || '21:00';
    state.settings.festival = { theme: pick.theme, nights: pick.nights, time: pick.time };
    saveSettings();
    festivalBuild(pick);
  };
}

async function festivalBuild(pick) {
  const body = $('#festival-body');
  const t = ++festival.token;
  body.onclick = null;
  body.innerHTML = `<div class="tn-loading">${Array.from({ length: 4 }, () => '<div class="sk fest-sk"></div>').join('')}</div>`;
  const theme = FESTIVALS.find((f) => f.id === pick.theme) || FESTIVALS[0];
  const pages = await Promise.all([1, 2].map((page) => tmdb('discover/movie', festivalParams(theme.id, myProviderIds(), state.region, page)).catch(() => ({ results: [] }))));
  if (t !== festival.token) return;
  const skip = (m) => { const e = state.library[keyOf(m)]; return e?.seen || e?.rating === 'down'; };
  const pool = tonightOrder([...new Map(pages.flatMap((d) => d.results || []).map((m) => [m.id, norm(m, 'movie')])).values()].filter((m) => !skip(m)));
  const chosen = pool.slice(0, Number(pick.nights));
  if (!chosen.length) {
    body.innerHTML = `<header class="sheet-head"><h2>Festival à la maison</h2></header>
      <p class="empty">Pas assez de films de ce thème sur tes abonnements${myProviderIds().length ? '' : ' (aucun abonnement coché dans les Réglages)'}. Essaie un autre thème.</p>
      <div class="sheet-foot"><button type="button" class="btn block fest-back">Changer de thème</button></div>`;
    body.querySelector('.fest-back').onclick = festivalAsk;
    return;
  }
  await mapLimit(chosen, 6, async (m) => {
    const [d, p] = await Promise.all([tmdb(`movie/${m.id}`).catch(() => ({})), providersFor(m)]);
    m.runtime = d.runtime || 0;
    m._avail = availability(p);
  });
  if (t !== festival.token) return;
  const plan = festivalSchedule(chosen, pick.day, pick.time);
  festival.plan = { theme, pick, plan };
  const dayLabel = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  const range = `${plan.length} soirs, du ${dayLabel(plan[0].day)} au ${dayLabel(plan.at(-1).day)}`;
  body.innerHTML = `<header class="sheet-head"><h2>Festival ${esc(theme.label)}</h2><p>${esc(plan.length > 1 ? range : `Un soir, le ${dayLabel(plan[0].day)}`)}</p></header>
    <ol class="fest-list">${plan.map(({ film: m, day, start }) => {
      const where = m._avail?.mine[0];
      const meta = [year(m.release_date), m.runtime ? runtime(m.runtime) : '', m.runtime ? `fini vers ${endAt(start, m.runtime)}` : '', where ? cleanName(where.provider_name) : ''].filter(Boolean);
      return `<li><button type="button" class="fest-item" data-id="${m.id}">
        <span class="fest-day"><b>${esc(dayLabel(day).split(' ')[0])}</b><small>${esc(new Date(`${day}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }))} · ${pick.time.replace(':', 'h')}</small></span>
        ${m.poster_path ? `<img loading="lazy" src="${img(m.poster_path, 'w92')}" alt="">` : '<span class="fest-ph"></span>'}
        <span class="fest-main"><b>${esc(m.title)}</b><small>${meta.map(esc).join(' · ')}</small></span>
      </button></li>`;
    }).join('')}</ol>
    <div class="tn-actions fest-actions">
      <button type="button" class="btn primary fest-ics">${icon('calendar')}Ajouter à l'agenda</button>
      <button type="button" class="btn fest-list-save">${icon('list')}Enregistrer en liste</button>
      <button type="button" class="btn fest-again">${icon('shuffle')}Autre programme</button>
    </div>
    <button type="button" class="link tn-back fest-back">Changer de thème</button>`;
  body.querySelectorAll('.fest-item').forEach((b) => {
    b.onclick = () => { $('#festival').close(); openTitle('movie', Number(b.dataset.id)); };
  });
  body.querySelector('.fest-ics').onclick = () => {
    const events = plan.map(({ film: m, start }) => ({
      title: m.title,
      start,
      minutes: m.runtime || 120,
      location: m._avail?.mine[0] ? cleanName(m._avail.mine[0].provider_name) : '',
      url: `${location.origin}${titlePath('movie', m.id, m.title)}`,
      description: `Festival ${theme.label}`,
    }));
    downloadIcs(toIcsMany(events), `Festival ${theme.label}`);
    toast('Programme ajouté : ouvre le fichier pour l’enregistrer dans ton agenda');
  };
  const save = body.querySelector('.fest-list-save');
  save.onclick = () => {
    const id = createList(`Festival ${theme.label}`);
    [...plan].reverse().forEach(({ film }) => toggleInList(id, film, true));
    save.disabled = true;
    save.lastChild.textContent = 'Liste créée';
    toast(`Liste « Festival ${theme.label} » créée.`);
  };
  body.querySelector('.fest-again').onclick = () => festivalBuild(pick);
  body.querySelector('.fest-back').onclick = festivalAsk;
  body.scrollTop = 0;
}

// ─── Éphéméride : un classique sorti ce jour-là, il y a 10 à 70 ans ─────────

let ephemeris = null; // { day, promise }

async function loadEphemeris(day) {
  const dates = anniversaries(day);
  const pages = await Promise.all(dates.map(({ date }) => tmdb('discover/movie', {
    'primary_release_date.gte': date, 'primary_release_date.lte': date, sort_by: 'vote_count.desc', 'vote_count.gte': '1000', include_adult: 'false',
  }).catch(() => ({ results: [] }))));
  const found = pages.flatMap((d, i) => (d.results || []).slice(0, 2).map((m) => ({ ...norm(m, 'movie'), _years: dates[i].years })))
    .sort((a, b) => b.vote_count - a.vote_count).slice(0, 8);
  await mapLimit(found, 4, async (m) => { m._avail = availability(await providersFor(m)); });
  // Dispo chez moi d'abord, sinon le plus connu.
  return found.find((m) => m._avail.mine.length) || found[0] || null;
}

async function fillEphemeris() {
  const box = $('#ephemeris');
  const day = isoDay(0);
  if (ephemeris?.day !== day) ephemeris = { day, promise: loadEphemeris(day).catch(() => null) };
  const m = await ephemeris.promise;
  if (!m) { box.hidden = true; return; }
  const date = new Date(`${m.release_date}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
  const where = m._avail.mine[0];
  box.innerHTML = `${m.backdrop_path || m.poster_path ? `<img src="${img(m.backdrop_path || m.poster_path, 'w300')}" alt="">` : ''}
    <span class="eph-text"><small>Il y a ${m._years} ans jour pour jour, première sortie de</small>
    <b>${esc(m.title)}</b><small>${esc(date)}${where ? ` · à revoir sur ${esc(cleanName(where.provider_name))}` : ''}</small></span>
    ${icon('chevron-left', 'eph-go')}`;
  box.onclick = () => openTitle('movie', m.id);
  box.setAttribute('aria-label', `Il y a ${m._years} ans sortait ${m.title}. Ouvrir la fiche`);
  box.hidden = false;
}

async function renderForYou() {
  const token = ++foryouToken;
  fillEphemeris();
  const grid = $('#foryou-grid');
  const bar = $('#foryou-genres');
  const members = watchers();
  const group = members.length > 1;
  $('#foryou-sub').textContent = group
    ? `Ce qui devrait plaire à ${listFr(['toi', ...members.slice(1).map((p) => p.name)])}, sans ce que l'un de vous a déjà vu.`
    : "D'après tes notes et ce que tu regardes, uniquement sur tes abonnements. Plus tu notes, plus c'est juste.";
  renderTogether(members);
  renderTasteStrip(group);

  const chipIds = [null, GENRES.action, GENRES.aventure, GENRES.thriller, GENRES.sf, GENRES.crime, GENRES.drame, GENRES.guerre];
  bar.innerHTML = `<div class="seg" role="group" aria-label="Type">${MEDIA_TABS
    .map(([k, l]) => `<button type="button" data-media="${k}" class="${foryouMedia === k ? 'on' : ''}" aria-pressed="${foryouMedia === k}">${l}</button>`).join('')}</div>
    <div class="pills" role="group" aria-label="Genre">${chipIds
    .map((id) => `<button type="button" class="pill${foryouGenre === id ? ' on' : ''}" data-id="${id ?? ''}" aria-pressed="${foryouGenre === id}">${id ? esc(state.genreNames[id] || '') : 'Tous genres'}</button>`).join('')}</div>`;
  bar.querySelectorAll('[data-media]').forEach((b) => {
    b.onclick = () => { foryouMedia = b.dataset.media; renderForYou(); };
  });
  bar.querySelectorAll('[data-id]').forEach((b) => {
    b.onclick = () => { foryouGenre = b.dataset.id ? Number(b.dataset.id) : null; renderForYou(); };
  });

  const canRate = members.some((p) => hasSignal(p.lib, p.signals));
  if (canRate) {
    bar.insertAdjacentHTML('beforeend', `<span class="spacer"></span>${sortHtml('foryou', 'Pour toi d’abord', ['rating', 'popular', 'new', 'old', 'title'])}`);
    bindSort(bar, renderForYou);
  }

  if (!canRate) {
    grid.innerHTML = `<div class="empty foryou-empty"><p>${group
      ? "Personne n'a encore donné d'avis. Note quelques titres, ou calibre les goûts de tes proches depuis leur profil."
      : 'Note quelques films et séries que tu as vus : les recommandations apparaîtront ici, filtrées sur tes abonnements. Tu peux aussi importer ton historique Letterboxd, IMDb ou Trakt dans les réglages.'}</p>
      <button type="button" class="btn primary">${icon('star')}Noter des films</button></div>`;
    grid.querySelector('.foryou-empty .btn').onclick = openRate;
    return;
  }

  const pending = forYouMovies(members);
  if (!grid.querySelector('.card')) grid.innerHTML = skeletons(12);
  let movies;
  try {
    movies = await pending;
  } catch (err) {
    if (token === foryouToken) grid.innerHTML = `<p class="empty error">${esc(err.message)}</p>`;
    return;
  }
  if (token !== foryouToken) return;
  // Genre film → équivalent série (Action → « Action & Adventure »…).
  const inGenre = (m) => !foryouGenre || (m.genre_ids || []).some((g) => g === foryouGenre
    || (m.media === 'tv' && convertGenres([foryouGenre], 'tv', state.genreIds.tv).includes(g)));
  const shown = movies.filter((m) => (foryouMedia === 'all' || m.media === foryouMedia) && inGenre(m) && !state.signals[keyOf(m)]?.pass).slice(0, 48);
  // Le tri range les 48 meilleures suggestions : il ne fait pas entrer de titres moins adaptés.
  renderGrid(grid, sortItems(shown, sortOf('foryou')), { empty: 'Rien de disponible sur tes abonnements ici. Note plus de titres pour élargir.' });
  const byKey = new Map(shown.map((m) => [keyOf(m), m]));
  grid.querySelectorAll('.card').forEach((el) => {
    const m = byKey.get(el.dataset.key);
    if (!m) return;
    el.querySelector('.poster').insertAdjacentHTML('beforeend',
      `<button type="button" class="pass-btn" title="Pas pour moi" aria-label="Pas pour moi : ${esc(m.title)}">${icon('close')}</button>`);
    el.querySelector('.pass-btn').onclick = (ev) => { ev.stopPropagation(); passTitle(m, el); };
  });
}

// Ce que l'algorithme a compris de mes goûts (réalisateurs, acteurs, genres, époques), et « Affiner mes goûts ».
const DIM_LABEL = { director: 'Réalisation', actor: 'Interprétation', genre: 'Genre', decade: 'Époque' };
function renderTasteStrip(group) {
  const box = $('#foryou-taste');
  if (!box) return;
  const prof = learn(state.library, { signals: state.signals, details: feats });
  if (!prof.n) { box.hidden = true; return; }
  const { likes, dislikes } = tasteSummary(prof, { likes: 6, dislikes: 3 });
  const label = (x) => (x.dim === 'decade' ? `Années ${reasonLabel('decade', x.v)}` : reasonLabel(x.dim, x.v));
  const chips = (xs, cls) => xs.map((x) => [label(x), x]).filter(([l]) => l)
    .map(([l, x]) => `<span class="taste-chip ${cls}" title="${esc(DIM_LABEL[x.dim])}">${esc(l)}</span>`).join('');
  const sig = prof.n - prof.explicit;
  box.hidden = false;
  box.innerHTML = `<div class="taste-text"><p class="taste-learn">${group ? 'Tes goûts · ' : ''}Appris de ${[prof.explicit && plural(prof.explicit, 'avis', 'avis'), sig && plural(sig, 'signal', 'signaux')].filter(Boolean).join(' et ')}</p>
      ${likes.length || dislikes.length ? `<div class="taste-chips">${chips(likes, 'like')}${dislikes.length ? `<span class="taste-sep">Moins</span>${chips(dislikes, 'dislike')}` : ''}</div>` : ''}</div>
    <button type="button" class="btn small taste-refine">${icon('sliders')}Affiner mes goûts</button>`;
  box.querySelector('.taste-refine').onclick = openRate;
}

// ─── Affiner mes goûts : des titres très connus, notés un par un ─────────────
// L'ordre suit taste.js (nextToRate) : chaque avis porte sur ce que l'algorithme connaît le moins.
const RATE_POOL = [['movie/top_rated', 4, 'movie'], ['movie/popular', 3, 'movie'], ['tv/top_rated', 2, 'tv'], ['tv/popular', 1, 'tv']];
let ratePoolP = null;
const ratePool = () => (ratePoolP ||= Promise.all(RATE_POOL.flatMap(([path, pages, media]) => Array.from({ length: pages }, (_, i) =>
  tmdb(path, { page: i + 1 }).then((d) => (d.results || []).map((r) => norm(r, media))).catch(() => []))))
  .then((ls) => ls.flat().filter((m) => !(m.genre_ids || []).some((g) => TV_JUNK.includes(g)) && (m.vote_count || 0) >= (m.media === 'tv' ? 300 : 1500))));
let rateSession = null; // { pool, votes, busy }
const rateNext = (s) => nextToRate(s.pool, learn(state.library, { signals: state.signals, details: feats }), { lib: state.library, signals: state.signals })[0];

async function openRate() {
  const dlg = $('#rate');
  const body = $('#rate-body');
  if (!dlg.open) dlg.showModal();
  const s = (rateSession = { pool: [], votes: 0, busy: false });
  dlg.onclose = () => {
    if (rateSession === s) rateSession = null;
    body.innerHTML = '';
    if (s.votes && currentView === 'foryou') renderForYou();
  };
  body.innerHTML = '<div class="deck"><div class="sk deck-sk"></div></div>';
  try {
    s.pool = await ratePool();
  } catch (err) {
    body.innerHTML = `<p class="empty error">${esc(err.message)}</p>`;
    return;
  }
  if (rateSession === s && dlg.open) drawRate(s);
}

function drawRate(s) {
  const body = $('#rate-body');
  const m = rateNext(s);
  const head = `<header class="sheet-head"><h2>Affiner mes goûts</h2>
    <p>${s.votes ? `${plural(s.votes, 'avis', 'avis')} cette fois. Pour toi en tient compte tout de suite.` : 'Note ce que tu as vu, passe le reste.'}</p></header>`;
  if (!m) {
    body.innerHTML = `${head}<p class="empty small">Tu as fait le tour des titres les plus connus. Continue en notant depuis la fiche des films que tu vois.</p>
      <div class="sheet-foot"><button type="button" class="btn primary block rate-done">Terminer</button></div>`;
    body.querySelector('.rate-done').onclick = () => $('#rate').close();
    return;
  }
  const key = keyOf(m);
  const meta = [year(m.release_date), kindLabel(m.media), ...(m.genre_ids || []).slice(0, 2).map((g) => state.genreNames[g])].filter(Boolean).join(' · ');
  body.innerHTML = `${head}
    <div class="swipe deck" aria-live="polite">
      <article class="swipe-card" tabindex="0" aria-label="${esc(m.title)}">
        <div class="swipe-poster">${m.poster_path ? `<img src="${img(m.poster_path, 'w500')}" alt="" draggable="false">` : `<div class="noposter"><span>${esc(m.title)}</span></div>`}
          <span class="swipe-stamp like">J'aime</span><span class="swipe-stamp pass">Pas aimé</span></div>
        <div class="swipe-text"><h2>${esc(m.title)}</h2><p class="sub">${esc(meta)}</p></div>
      </article>
      ${raterHtml(key, { big: true })}
      <div class="deck-btns rate-acts">
        <button type="button" class="btn" data-v="down" title="Pas aimé (flèche gauche)">Pas aimé</button>
        <button type="button" class="btn" data-v="skip" title="Pas vu (flèche bas)">Pas vu</button>
        <button type="button" class="btn" data-v="want" title="À voir (touche V)">À voir</button>
        <button type="button" class="btn primary" data-v="up" title="J'aime (flèche droite)">J'aime</button>
      </div>
      <p class="note swipe-help">${matchMedia('(hover: none)').matches ? 'Glisse la carte ou touche les étoiles (moitié gauche : demi-étoile).' : 'Glisse la carte, touche les étoiles, ou utilise ← ↓ → et 1 à 5.'}</p>
    </div>
    <div class="sheet-foot"><button type="button" class="btn block rate-done">Terminer</button></div>`;
  const cardEl = body.querySelector('.swipe-card');
  const raterEl = body.querySelector('.rater');
  const vote = (v, stars) => {
    if (s.busy || rateSession !== s) return;
    s.busy = true;
    if (v === 'up' || v === 'down') setLib(m, thumbPatch(state.library[key] || {}, v));
    if (v === 'stars') setLib(m, starsPatch(stars));
    if (v === 'want') setLib(m, { watchlist: true });
    if (v === 'skip' || v === 'want') signal(m, 'asked', 1);
    if (v !== 'skip') s.votes++;
    const like = v === 'up' || (v === 'stars' && stars >= 3.5);
    const dislike = v === 'down' || (v === 'stars' && stars <= 2);
    cardEl.classList.add('gone');
    cardEl.dataset.lean = like ? 'like' : dislike ? 'pass' : '';
    cardEl.style.transform = like || dislike ? `translateX(${like ? 120 : -120}%) rotate(${like ? 12 : -12}deg)` : 'translateY(48px) scale(0.96)';
    announce(`${m.title} : ${v === 'stars' ? starsText(stars) : { up: "j'aime", down: 'pas aimé', skip: 'pas vu', want: 'à voir' }[v]}`);
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    // Les étoiles restent visibles un instant avant la carte suivante.
    setTimeout(() => { s.busy = false; if (rateSession === s) drawRate(s); }, reduced ? 0 : v === 'stars' ? 380 : 220);
  };
  s.vote = vote;
  body.querySelectorAll('.rate-acts [data-v]').forEach((b) => { b.onclick = () => vote(b.dataset.v); });
  body.querySelector('.rate-done').onclick = () => $('#rate').close();
  bindRater(raterEl, m, (v) => { if (v) vote('stars', v); }, { commit: false });
  bindSwipe(cardEl, (like) => vote(like ? 'up' : 'down'));
}

// ← ↓ → V et 1 à 5 dans « Affiner mes goûts ».
document.addEventListener('keydown', (e) => {
  if (!$('#rate')?.open || !rateSession?.vote || e.altKey || e.ctrlKey || e.metaKey) return;
  const el = document.activeElement;
  if (el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable)) return;
  const v = { ArrowLeft: 'down', ArrowDown: 'skip', ArrowRight: 'up', v: 'want', w: 'want' }[e.key];
  if (v) rateSession.vote(v);
  else if (/^[1-5]$/.test(e.key)) rateSession.vote('stars', Number(e.key));
  else return;
  e.preventDefault();
  e.stopPropagation();
}, true);

// ─── Ma liste ────────────────────────────────────────────────────────────────

let listTab = 'watchlist';
let listToken = 0;
let openListId = null; // liste personnalisée ouverte (onglet « Listes »)

const LIST_FILTERS = {
  watchlist: (e) => e.watchlist,
  watching: (e) => !e.seen && (e.paused || (e.media === 'tv' && (e.follow || hasProgress(e)))),
  seen: (e) => e.seen,
};
const LIST_EMPTY = {
  watchlist: 'Ajoute des films et séries avec « À voir » pour les retrouver ici.',
  watching: 'Coche des épisodes, suis une série ou réponds « Je reprendrai » au retour d’une plateforme pour retrouver le titre ici.',
  seen: 'Marque des titres comme vus pour les retrouver ici.',
};

// still : mise à jour sur place (pas d'animation d'entrée), après un clic sur une carte de la liste.
// Onglets triables : ordre naturel, puis tris proposés.
const LIST_SORTS = {
  watchlist: ['Disponibles d’abord', ['added', 'rating', 'new', 'old', 'title']],
  watching: ['À reprendre d’abord', ['rating', 'new', 'title']],
  seen: ['Vus récemment', ['mine', 'rating', 'new', 'old', 'title']],
};

async function renderList({ still = false } = {}) {
  const token = ++listToken;
  const grid = $('#list-grid');
  renderRecap(listTab === 'seen');
  if (!LIST_SORTS[listTab]) $('#seen-mode').hidden = true;
  if (listTab === 'lists') return renderLists(grid, token, { still });
  if (listTab === 'subs') return renderSubs(grid, token, { still });
  if (listTab === 'history') return renderHistory(grid, token);
  grid.className = 'grid';
  const items = Object.values(state.library)
    .filter(LIST_FILTERS[listTab])
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map((e) => ({ ...e }));
  if (listTab === 'watching') {
    items.forEach((m) => { m._role = m.resume ? `Reprendre ${m.resume}` : m.paused ? (m.pos ? `Reprendre à ${clockText(m.pos)}` : 'À reprendre') : hasProgress(m) ? 'À jour' : 'Suivie'; });
  }
  const journal = listTab === 'seen' && state.settings.seenView === 'journal';
  const sortable = items.length > 1 && !journal; // le journal est chronologique par nature
  $('#seen-mode').hidden = !(listTab === 'seen' ? items.length : sortable);
  $('#seen-mode .seg').hidden = listTab !== 'seen';
  const sortBox = $('#list-sort');
  sortBox.hidden = !sortable;
  if (sortBox.dataset.tab !== listTab) {
    sortBox.dataset.tab = listTab;
    sortBox.innerHTML = sortHtml(`list-${listTab}`, ...LIST_SORTS[listTab]);
    bindSort(sortBox, () => renderList({ still: true }));
  }
  $('#seen-mode').querySelectorAll('[data-seen-view]').forEach((b) => b.classList.toggle('active', (b.dataset.seenView === 'journal') === journal));
  if (journal) {
    $('#list-count').textContent = items.length ? plural(items.length, 'titre vu', 'titres vus') : 'Aucun titre vu';
    return renderJournal(grid, items);
  }
  if (!still && items.length) grid.innerHTML = skeletons(Math.min(items.length, 12));
  await Promise.all(items.map(async (m) => { m._avail = availability(await providersFor(m)); }));
  if (token !== listToken) return;
  const count = $('#list-count');
  if (listTab === 'watchlist') {
    items.sort((a, b) => b._avail.mine.length - a._avail.mine.length);
    const ready = items.filter((m) => m._avail.mine.length).length;
    count.textContent = items.length ? `${plural(items.length, 'titre')} · ${plural(ready, 'disponible')} ce soir` : 'Aucun titre';
  } else if (listTab === 'watching') {
    // À reprendre d'abord.
    items.sort((a, b) => Boolean(b.resume || b.paused) - Boolean(a.resume || a.paused));
    count.textContent = items.length ? plural(items.length, 'titre en cours', 'titres en cours') : 'Aucun titre en cours';
  } else {
    count.textContent = items.length ? plural(items.length, 'titre vu', 'titres vus') : 'Aucun titre vu';
  }
  renderGrid(grid, sortItems(items, sortOf(`list-${listTab}`)), { still, empty: LIST_EMPTY[listTab] });
}

// Vue « Journal » de « Déjà vus » : chronologie par mois, avec étoiles, lieu, compagnie et critique.
function renderJournal(grid, items) {
  grid.className = 'journal-view';
  const groups = journalMonths(items);
  if (!groups.length) { grid.innerHTML = `<p class="empty">${LIST_EMPTY.seen}</p>`; return; }
  const thisYear = new Date().getFullYear();
  grid.innerHTML = groups.map((g) => {
    const month = new Date(g.year, g.month).toLocaleString('fr-FR', { month: 'long' });
    return `<section class="jv-month">
      <h3><span>${month[0].toUpperCase()}${month.slice(1)}${g.year !== thisYear ? ` ${g.year}` : ''}</span><small>${plural(g.items.length, 'titre')}</small></h3>
      <ol class="jv-list">${g.items.map((e) => {
        const d = new Date(e.seenAt || e.updatedAt);
        const meta = [e.stars ? starsHtml(e.stars) : '', esc(whereLabel(e.where)), e.with ? `avec ${esc(e.with)}` : ''].filter(Boolean).join('<span class="sep" aria-hidden="true">·</span>');
        return `<li><a class="jv-item" href="#${e.media === 'tv' ? 'serie' : 'film'}/${e.id}" data-open-media="${e.media || 'movie'}" data-open-id="${e.id}">
          <span class="jv-day"><b>${d.getDate()}</b><small>${d.toLocaleString('fr-FR', { weekday: 'short' }).replace('.', '')}</small></span>
          ${e.poster_path ? `<img loading="lazy" src="${img(e.poster_path, 'w92')}" alt="">` : '<span class="jv-ph"></span>'}
          <span class="jv-main"><b>${esc(e.title)}</b><small>${[year(e.release_date), e.media === 'tv' ? 'Série' : ''].filter(Boolean).join(' · ')}</small>
            ${meta ? `<span class="jv-meta">${meta}</span>` : ''}
            ${e.review ? `<span class="jv-review">${esc(e.review)}</span>` : ''}</span>
        </a></li>`;
      }).join('')}</ol></section>`;
  }).join('');
  grid.onclick = (ev) => {
    const a = ev.target.closest('[data-open-id]');
    if (!a || ev.metaKey || ev.ctrlKey) return;
    ev.preventDefault();
    openTitle(a.dataset.openMedia, Number(a.dataset.openId));
  };
}

// Bilan « Ton année ciné » en tête de « Déjà vus » : titres marqués vus cette année.
const MONTHS = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];

function renderRecap(show) {
  const el = $('#list-recap');
  const r = show && yearInReview(Object.values(state.library), new Date().getFullYear(), state.genreNames);
  el.hidden = !r?.total;
  if (!r?.total) { el.innerHTML = ''; return; }
  const w = watchYear(watchSessions, r.year);
  const max = Math.max(...r.months);
  const now = new Date().getMonth();
  const fig = (n, one, many) => n === 0 ? '' : `<div class="recap-fig"><b>${n.toLocaleString('fr-FR')}</b><span>${n > 1 ? many : one}</span></div>`;
  const facts = [
    r.genres.length && `<p><span>Genres</span>${esc(r.genres.map((g) => g.name).join(', '))}</p>`,
    r.decade && r.decade.count > 1 && `<p><span>Décennie</span>Années ${r.decade.decade < 2000 ? r.decade.decade % 100 : r.decade.decade} · ${plural(r.decade.count, 'titre')}</p>`,
    r.best.length && `<p><span>Tes meilleurs</span>${esc(r.best.map((e) => e.title).join(', '))}</p>`,
    r.avgStars && `<p><span>Note moyenne</span>${String(r.avgStars).replace('.', ',')} sur 5</p>`,
    w && `<p><span>Temps suivi</span>${w.hours} h${w.episodes > 1 ? `, ${w.episodes} épisodes` : ''}, surtout sur ${esc(SERVICE_NAMES[w.service] || w.service)}</p>`,
    w?.showCount > 2 && `<p><span>Série favorite</span>${esc(w.show)} · ${plural(w.showCount, 'épisode')}</p>`,
    r.companion && `<p><span>Le plus souvent avec</span>${esc(r.companion.name)} · ${plural(r.companion.count, 'fois', 'fois')}</p>`,
  ].filter(Boolean).join('');
  el.innerHTML = `<div class="recap-main">
      <h2>Ton année ${r.year}</h2>
      <div class="recap-figs">${fig(r.films, 'film', 'films')}${fig(r.series, 'série', 'séries')}${fig(r.theater, 'en salle', 'en salle')}${fig(r.loved, 'coup de cœur', 'coups de cœur')}</div>
      ${facts ? `<div class="recap-facts">${facts}</div>` : ''}
    </div>
    <div class="recap-chart" role="img" aria-label="${esc(r.months.map((n, i) => `${new Date(2000, i).toLocaleString('fr-FR', { month: 'long' })} ${n}`).join(', '))}">
      ${r.months.map((n, i) => `<div class="recap-bar${i > now ? ' future' : ''}" title="${n}"><i style="height:${max ? Math.round((n / max) * 100) : 0}%"></i><span>${MONTHS[i]}</span></div>`).join('')}
    </div>`;
}

// Onglet « Mes abos » : ce que chaque abonnement payant apporte vraiment à ma liste (À voir + séries en cours).
const VERDICTS = {
  keep: ['keep', 'À garder'],
  cancel: ['cancel', 'Résiliable sans rien perdre'],
  unused: ['unused', 'Rien de ta liste en ce moment'],
};

async function renderSubs(grid, token, { still }) {
  grid.className = 'subs-view';
  const count = $('#list-count');
  const groups = subscriptionGroups(state.settings.providers || [], (id) => isFree({ provider_id: id }));
  const items = Object.values(state.library).filter((e) => LIST_FILTERS.watchlist(e) || LIST_FILTERS.watching(e)).map((e) => ({ ...e }));
  if (!groups.length || !items.length) {
    count.textContent = groups.length ? plural(groups.length, 'abonnement payant', 'abonnements payants') : 'Aucun abonnement payant';
    grid.innerHTML = `<p class="empty">${groups.length
      ? 'Ajoute des titres « À voir » : l’audit compare ta liste à tes abonnements.'
      : 'Coche tes abonnements payants dans les Réglages pour voir ce que chacun t’apporte.'}</p>`;
    return;
  }
  if (!still) grid.innerHTML = `<div class="sub-card"><div class="sk sk-title"></div><div class="sk sk-line"></div><div class="sk sk-line short"></div></div>`.repeat(Math.min(groups.length, 3));
  const rows = [];
  await mapLimit(items, 6, async (m) => {
    const [p, full] = await Promise.all([providersFor(m), linksFull(m)]);
    const a = availability(p);
    m._avail = a;
    rows.push({
      item: m,
      mine: a.mine.map((x) => x.provider_id),
      freeElsewhere: a.free.length > 0,
      leaving: (full.leaving || []).map((l) => ({ id: l.id, until: String(l.until || '').slice(0, 10) })).filter((l) => l.until),
      others: a.otherSubs.map((x) => ({ id: x.provider_id, name: cleanName(x.provider_name), logo: x.logo_path, provider: x })),
    });
  });
  if (token !== listToken) return;
  // Ordre de ma liste (récents d'abord), indépendant de l'ordre d'arrivée des réponses.
  const order = new Map(items.map((m, i) => [keyOf(m), i]));
  rows.sort((a, b) => order.get(keyOf(a.item)) - order.get(keyOf(b.item)));
  const audit = auditSubscriptions(groups, rows, isoDay(0));
  const spare = audit.groups.filter((g) => g.verdict !== 'keep').length;
  count.textContent = `${plural(items.length, 'titre analysé', 'titres analysés')}${spare ? ` · ${plural(spare, 'abonnement résiliable', 'abonnements résiliables')}` : ''}`;
  const logoOf = (g) => (g.logo ? `<img class="sub-logo" src="${logoSrc({ logo_path: g.logo, provider_name: g.name })}" alt="">` : '');
  const stat = (n, one, many) => `<span><b>${n.toLocaleString('fr-FR')}</b> ${n > 1 ? many : one}</span>`;
  grid.innerHTML = `${audit.groups.map((g, i) => {
    const [cls, label] = VERDICTS[g.verdict];
    const included = g.members.filter((n) => n !== g.name).map(cleanName);
    return `<section class="sub-card" data-g="${i}">
      <header class="sub-head">${logoOf(g)}
        <div class="sub-name"><h2>${esc(g.name)}</h2>${g.key.startsWith('via:') && included.length ? `<p>Inclut ${esc(included.join(', '))}</p>` : ''}</div>
        <span class="sub-verdict ${cls}">${label}</span>
      </header>
      <p class="sub-stats">${stat(g.titles.length, 'titre de ta liste', 'titres de ta liste')}${stat(g.only.length, 'seulement ici', 'seulement ici')}${g.leaving.length ? stat(g.leaving.length, 'part bientôt', 'partent bientôt') : ''}</p>
      ${g.verdict === 'cancel' ? '<p class="note">Tout ce que ta liste y trouve est aussi sur tes autres services ou en accès gratuit.</p>' : ''}
      ${g.verdict === 'keep' || g.leaving.length ? '<div class="grid small sub-grid"></div>' : ''}
    </section>`;
  }).join('')}
    ${audit.missing.length ? `<h2 class="section-title">À reprendre ?</h2>
      <p class="note sub-intro">Services que tu n’as pas et qui ont le plus de titres de ta liste introuvables ailleurs.</p>
      ${audit.missing.slice(0, 3).map((m, i) => `<section class="sub-card" data-m="${i}">
        <header class="sub-head"><img class="sub-logo" src="${logoSrc({ logo_path: m.logo, provider_name: m.name })}" alt="">
          <div class="sub-name"><h2>${esc(m.name)}</h2></div></header>
        <p class="sub-stats">${stat(m.titles.length, 'titre de ta liste introuvable ailleurs', 'titres de ta liste introuvables ailleurs')}</p>
        <div class="grid small sub-grid"></div>
      </section>`).join('')}` : ''}
    <p class="note sub-foot">D’après ta liste « À voir » et tes séries en cours. Les catalogues changent chaque mois : refais le point avant de résilier.</p>`;
  const MAX = 12;
  audit.groups.forEach((g, i) => {
    const el = grid.querySelector(`[data-g="${i}"] .sub-grid`);
    if (!el) return;
    const until = new Map(g.leaving.map((l) => [keyOf(l.item), l.until]));
    // Départs d'abord, puis les titres qu'on ne trouve que là.
    const list = [...new Set([...g.leaving.map((l) => l.item), ...g.only])].slice(0, MAX)
      .map((m) => ({ ...m, _role: until.has(keyOf(m)) ? `Part le ${dayMonth(until.get(keyOf(m)))}` : 'Seulement ici' }));
    renderGrid(el, list, { still });
  });
  audit.missing.slice(0, 3).forEach((m, i) => renderGrid(grid.querySelector(`[data-m="${i}"] .sub-grid`), m.titles.slice(0, 6), { still }));
}

// Onglet « Listes » : mes listes personnalisées, partageables (/liste/<id>).
function renderLists(grid, token, { still }) {
  grid.className = 'lists-view';
  if (openListId && !state.lists[openListId]) openListId = null;
  if (openListId) return renderListDetail(grid, state.lists[openListId], token, { still });
  if (openParcoursId) return renderParcoursDetail(grid, token, { still });
  const lists = sortedLists();
  $('#list-count').textContent = lists.length ? plural(lists.length, 'liste') : 'Aucune liste';
  const posters = (l) => [0, 1, 2, 3].map((i) => (l.items[i]?.poster_path
    ? `<img class="fade" loading="lazy" src="${img(l.items[i].poster_path, 'w185')}" alt="">` : '<span></span>')).join('');
  grid.innerHTML = `<form class="list-new">
      <label class="field">${icon('plus')}<input type="text" maxlength="80" placeholder="Nouvelle liste, ex. Films de Noël" aria-label="Nom de la nouvelle liste" required></label>
      <button type="submit" class="btn primary">Créer</button>
    </form>
    ${lists.length ? `<div class="list-cards">${lists.map((l) => `<button type="button" class="list-card" data-list-id="${l.id}">
        <span class="list-posters">${posters(l)}</span>
        <b>${esc(l.name)}</b><small>${plural(l.items.length, 'titre')}</small>
      </button>`).join('')}</div>`
    : '<p class="empty">Crée des listes à partager, puis ajoute des titres depuis leur fiche avec le bouton liste.</p>'}
    <section class="parcours" hidden></section>`;
  fadeIn(grid);
  fillParcours(grid.querySelector('.parcours'), token);
  grid.querySelector('.list-new').onsubmit = (e) => {
    e.preventDefault();
    const name = e.target.querySelector('input').value.trim();
    if (!name) return;
    openListId = createList(name);
    renderList();
  };
  grid.querySelectorAll('.list-card').forEach((b) => {
    b.onclick = () => { openListId = b.dataset.listId; renderList(); window.scrollTo(0, 0); };
  });
}

async function renderListDetail(grid, list, token, { still }) {
  $('#list-count').textContent = plural(list.items.length, 'titre');
  grid.innerHTML = `<div class="list-detail-head">
      <button type="button" class="btn back">${icon('chevron-left')}Listes</button>
      <h2 class="list-name">${esc(list.name)}</h2>
      <div class="list-tools">
        <button type="button" class="btn share">${icon('share')}Partager</button>
        <button type="button" class="btn rename">${icon('edit')}Renommer</button>
        <button type="button" class="btn danger delete">${icon('trash')}Supprimer</button>
      </div>
    </div>
    ${list.items.length > 1 ? `<div class="toolbar"><span class="spacer"></span>${sortHtml('lists', 'Ordre de la liste', ['rating', 'new', 'old', 'title'])}</div>` : ''}
    <div class="grid" id="list-items">${!still && list.items.length ? skeletons(Math.min(list.items.length, 12)) : ''}</div>`;
  const head = grid.querySelector('.list-detail-head');
  head.querySelector('.back').onclick = () => { openListId = null; renderList(); };
  head.querySelector('.share').onclick = () => shareLink(`${location.origin}/liste/${list.id}`, list.name);
  head.querySelector('.rename').onclick = () => {
    const h = head.querySelector('.list-name');
    const form = document.createElement('form');
    form.className = 'list-rename';
    form.innerHTML = `<input type="text" maxlength="80" required aria-label="Nom de la liste" value="${esc(list.name)}"><button type="submit" class="btn primary">OK</button>`;
    h.replaceWith(form);
    const input = form.querySelector('input');
    input.focus();
    input.select();
    form.onsubmit = (e) => {
      e.preventDefault();
      if (input.value.trim()) { list.name = input.value.trim(); list.updatedAt = Date.now(); saveLists(); }
      renderList({ still: true });
    };
    input.onkeydown = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); renderList({ still: true }); } };
  };
  const del = head.querySelector('.delete');
  del.onclick = () => {
    if (del.dataset.confirm) {
      delete state.lists[list.id];
      saveLists();
      openListId = null;
      toast(`Liste « ${list.name} » supprimée.`);
      renderList();
      return;
    }
    del.dataset.confirm = '1';
    del.lastChild.textContent = 'Confirmer';
    setTimeout(() => { if (del.isConnected) { delete del.dataset.confirm; del.lastChild.textContent = 'Supprimer'; } }, 4000);
  };
  bindSort(grid, () => renderList({ still: true }));
  const items = sortItems(list.items.map((it) => ({ ...it })), sortOf('lists'));
  await Promise.all(items.map(async (m) => { m._avail = availability(await providersFor(m)); }));
  if (token !== listToken) return;
  const box = grid.querySelector('#list-items');
  renderGrid(box, items, { still, empty: 'Liste vide. Ajoute des titres depuis leur fiche avec le bouton liste.' });
  box.querySelectorAll('.card').forEach((el, i) => {
    const rm = document.createElement('button');
    rm.type = 'button';
    rm.className = 'card-remove';
    rm.title = 'Retirer de la liste';
    rm.setAttribute('aria-label', `Retirer ${items[i].title} de la liste`);
    rm.innerHTML = icon('close');
    rm.onclick = (e) => {
      e.stopPropagation();
      toggleInList(list.id, items[i], false);
      announce(`${items[i].title} retiré de la liste`);
      renderList({ still: true });
    };
    el.querySelector('.poster').append(rm);
  });
}

// ─── Parcours cinéphile ──────────────────────────────────────────────────────
// Grands palmarès (Wikidata via le serveur), cochés au fil des films vus.

let openParcoursId = null;
let parcoursFilter = 'all';
let canonPromise = null;
const parcoursFilms = new Map(); // id du parcours → titres TMDB avec leur disponibilité

const loadCanon = () => (canonPromise ||= getJson('/api/canon').then((list) => {
  if (!list.some((p) => p.films?.length)) canonPromise = null; // Wikidata indisponible : on réessaiera
  return list;
}, (err) => { canonPromise = null; throw err; }));
const seenMovie = (id) => !!state.library[`movie:${id}`]?.seen;
const progressBar = (seen, total) => `<span class="saga-bar" aria-hidden="true"><span style="width:${total ? Math.round((seen / total) * 100) : 0}%"></span></span>`;

async function fillParcours(box, token) {
  const list = (await loadCanon().catch(() => [])).filter((p) => p.films?.length);
  if (token !== listToken || !box.isConnected || !list.length) return;
  box.hidden = false;
  box.innerHTML = `<div class="parcours-head"><h3>Parcours cinéphile</h3><p>Les grands palmarès, cochés au fil de tes films vus.</p></div>
    <div class="parcours-cards">${list.map((p) => {
      const seen = p.films.filter((f) => seenMovie(f.id)).length;
      return `<button type="button" class="parcours-card" data-parcours="${p.id}">
        <b>${esc(p.label)}</b><small>${esc(p.desc)}</small>
        <span class="pc-progress">${progressBar(seen, p.films.length)}<span>${seen} sur ${p.films.length}</span></span>
      </button>`;
    }).join('')}</div>`;
  box.querySelectorAll('.parcours-card').forEach((b) => {
    b.onclick = () => { openParcoursId = b.dataset.parcours; parcoursFilter = 'all'; renderList(); window.scrollTo(0, 0); };
  });
}

async function renderParcoursDetail(grid, token, { still }) {
  const p = (await loadCanon().catch(() => [])).find((x) => x.id === openParcoursId && x.films?.length);
  if (token !== listToken) return;
  if (!p) { openParcoursId = null; renderList(); return; }
  const seen = p.films.filter((f) => seenMovie(f.id)).length;
  $('#list-count').textContent = `${seen} sur ${p.films.length} vus`;
  const cached = parcoursFilms.get(p.id);
  grid.innerHTML = `<div class="list-detail-head">
      <button type="button" class="btn back">${icon('chevron-left')}Listes</button>
      <h2 class="list-name">${esc(p.label)}</h2>
      <div class="seg" role="group" aria-label="Afficher">
        <button type="button" data-pf="all">Tous</button><button type="button" data-pf="todo">Pas vus</button><button type="button" data-pf="mine">Dispo chez moi</button>
      </div>
    </div>
    <div class="parcours-sub">${progressBar(seen, p.films.length)}<span>${seen ? `Tu en as vu ${seen} sur ${p.films.length}` : `${p.films.length} films, aucun vu pour l'instant`}. ${esc(p.desc)}.${p.id === 'cesar' ? ' Liste partielle : Wikidata ne recense pas encore tous les lauréats.' : ''}</span></div>
    <div class="grid" id="list-items">${cached ? '' : skeletons(12)}</div>`;
  const head = grid.querySelector('.list-detail-head');
  head.querySelector('.back').onclick = () => { openParcoursId = null; renderList(); };
  const seg = head.querySelector('.seg');
  const box = grid.querySelector('#list-items');
  let films = cached;
  const mark = () => seg.querySelectorAll('button').forEach((b) => { b.classList.toggle('on', b.dataset.pf === parcoursFilter); b.setAttribute('aria-pressed', b.dataset.pf === parcoursFilter); });
  mark();
  const show = (anim) => {
    mark();
    const keep = { all: () => true, todo: (m) => !seenMovie(m.id), mine: (m) => m._avail?.mine.length }[parcoursFilter];
    renderGrid(box, films.filter(keep), {
      still: !anim,
      empty: parcoursFilter === 'mine' ? 'Aucun de ces films sur tes abonnements en ce moment.' : 'Tu les as tous vus. Bravo.',
    });
  };
  seg.onclick = (e) => {
    const f = e.target.closest('[data-pf]')?.dataset.pf;
    if (f && f !== parcoursFilter && films) { parcoursFilter = f; show(false); }
  };
  if (films) return show(!still && !cached);
  // Premier chargement : chaque carte remplace son emplacement dès que sa fiche arrive.
  const order = [...p.films].sort((a, b) => b.year - a.year);
  box.innerHTML = skeletons(order.length);
  const slots = [...box.children];
  const loaded = new Array(order.length);
  await mapLimit(order.map((f, i) => [f, i]), 10, async ([f, i]) => {
    const d = await detailsWithProviders('movie', f.id).catch(() => null);
    if (d) {
      const m = norm({ ...d, genre_ids: (d.genres || []).map((g) => g.id) }, 'movie');
      m._role = String(f.year);
      m._avail = availability(await providersFor(m));
      loaded[i] = m;
    }
    if (token !== listToken || !slots[i].isConnected) return;
    if (loaded[i] && parcoursFilter === 'all') slots[i].replaceWith(card(loaded[i], { avail: loaded[i]._avail }));
    else if (parcoursFilter === 'all') slots[i].remove();
  });
  films = loaded.filter(Boolean);
  if (films.length) parcoursFilms.set(p.id, films);
  if (token === listToken && box.isConnected) show(false);
}

// ─── Fiche film / série ──────────────────────────────────────────────────────

const TV_STATUS = {
  'Returning Series': 'En cours', Ended: 'Terminée', Canceled: 'Annulée', 'In Production': 'En production', Planned: 'Prévue', Pilot: 'Pilote',
};

let titleToken = 0;

// ─── Journal de visionnage ───────────────────────────────────────────────────
// Sur la fiche d'un titre vu : date, lieu, compagnie, critique (la note est dans l'en-tête de la fiche).

const pad2 = (n) => String(n).padStart(2, '0');
const dateValue = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };
const whereLabel = (w) => (w === 'cinema' ? 'Au cinéma' : w === 'home' ? 'Ailleurs' : w ? myProvider(Number(w))?.name || '' : '');
// Étoiles remplies au pourcentage (demi-étoiles) : contour + remplissage rogné.
const starRow = (v) => Array.from({ length: 5 }, (_, i) =>
  `<span class="st" style="--f:${Math.max(0, Math.min(1, v - i)) * 100}%">${icon('star')}<span class="st-fill">${icon('star')}</span></span>`).join('');
const starsHtml = (n) => `<span class="jr-mini" aria-label="${String(n).replace('.', ',')} sur 5">${starRow(n)}</span>`;

// ── Ta note : cinq étoiles, demi-étoiles au survol (moitié gauche / droite), clavier ← → 0-5.
// 3,5 étoiles et plus allument « J'aime », 2 et moins « Je n'aime pas ». Re-cliquer la même note la retire.
function raterHtml(key, { big = false } = {}) {
  return `<div class="rater${big ? ' big' : ''}" data-rkey="${key}" role="slider" tabindex="0" aria-label="Ta note sur 5"
    aria-valuemin="0" aria-valuemax="5" aria-valuenow="0"><span class="rater-stars">${starRow(0)}</span><span class="rater-val"></span></div>`;
}
function updateRater(el, preview = null) {
  const e = state.library[el.dataset.rkey] || {};
  const v = preview ?? (Number(e.stars) || 0);
  el.querySelectorAll('.st').forEach((st, i) => st.style.setProperty('--f', `${Math.max(0, Math.min(1, v - i)) * 100}%`));
  el.classList.toggle('preview', preview !== null);
  el.querySelector('.rater-val').textContent = v ? starsText(v) : e.rating === 'up' ? "J'aime" : e.rating === 'down' ? "Je n'aime pas" : '';
  el.setAttribute('aria-valuenow', String(Number(e.stars) || 0));
  el.setAttribute('aria-valuetext', e.stars ? `${String(e.stars).replace('.', ',')} sur 5` : 'Pas de note');
}
// commit : false → onRate(note) décide (pioche « Affiner mes goûts »).
function bindRater(el, movie, onRate, { commit = true } = {}) {
  const key = keyOf(movie);
  const valueAt = (ev) => {
    const stars = [...el.querySelectorAll('.st')];
    const i = stars.findIndex((st) => ev.clientX <= st.getBoundingClientRect().right);
    if (i < 0) return 5;
    const r = stars[i].getBoundingClientRect();
    return i + (ev.clientX - r.left < r.width / 2 ? 0.5 : 1);
  };
  const rate = (v) => {
    if (!commit) { onRate?.(v); return; }
    const wasSeen = !!state.library[key]?.seen;
    setLib(movie, starsPatch(v));
    if (!wasSeen && state.library[key]?.seen) seenTogether(movie);
    updateRater(el);
    announce(v ? `Ta note : ${starsText(v)}` : 'Note retirée');
    onRate?.(v);
  };
  el.addEventListener('pointermove', (ev) => { if (ev.pointerType === 'mouse' && ev.target.closest('.rater-stars')) updateRater(el, valueAt(ev)); });
  el.addEventListener('pointerleave', () => updateRater(el));
  el.addEventListener('click', (ev) => {
    ev.stopPropagation();
    if (!ev.target.closest('.rater-stars')) return;
    const v = valueAt(ev);
    rate(v === (Number(state.library[key]?.stars) || 0) ? 0 : v);
  });
  el.addEventListener('keydown', (ev) => {
    const cur = Number(state.library[key]?.stars) || 0;
    const v = ['ArrowRight', 'ArrowUp'].includes(ev.key) ? Math.min(5, cur + 0.5)
      : ['ArrowLeft', 'ArrowDown'].includes(ev.key) ? Math.max(0, cur - 0.5)
        : /^[0-5]$/.test(ev.key) ? Number(ev.key) : ['Backspace', 'Delete'].includes(ev.key) ? 0 : null;
    if (v === null) return;
    ev.preventDefault();
    ev.stopPropagation();
    rate(v);
  });
  updateRater(el);
}

function fillJournal(sec) {
  if (!sec) return;
  const e = state.library[sec.dataset.jkey];
  sec.hidden = !e?.seen;
  if (!e?.seen) { sec.innerHTML = ''; return; }
  const where = [['', 'Non précisé'], ['cinema', 'Au cinéma'],
    ...(state.settings.providers || []).map((p) => [String(p.id), p.name]), ['home', 'Ailleurs']];
  if (e.where && !where.some(([v]) => v === e.where)) where.splice(2, 0, [e.where, whereLabel(e.where) || 'Service']);
  sec.innerHTML = `<div class="track-head"><h3 class="section-title">Ton journal</h3></div>
    <div class="jr-row">
      <label class="jr-f"><span>Vu le</span><input type="date" data-j="date" max="${isoDay(0)}" value="${e.seenAt ? dateValue(e.seenAt) : ''}"></label>
      <label class="jr-f"><span>Où</span><select class="select" data-j="where">${where.map(([v, l]) => `<option value="${esc(v)}" ${(e.where || '') === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
      <label class="jr-f"><span>Avec</span><input type="text" data-j="with" maxlength="80" placeholder="Seul" value="${esc(e.with || '')}"></label>
    </div>
    <textarea class="jr-review" data-j="review" rows="3" maxlength="4000" placeholder="Ce que tu en as pensé" aria-label="Ta critique">${esc(e.review || '')}</textarea>`;
  const entry = () => state.library[sec.dataset.jkey];
  const set = (k, v) => {
    const x = entry();
    if (!x) return;
    if (v === '' || v == null) delete x[k]; else x[k] = v;
    saveLibrary();
  };
  sec.oninput = (ev) => {
    const k = ev.target.dataset.j;
    if (k === 'with' || k === 'review') set(k, ev.target.value.trim() ? ev.target.value : '');
  };
  sec.onchange = (ev) => {
    const k = ev.target.dataset.j;
    if (k === 'where') set('where', ev.target.value);
    if (k === 'date' && ev.target.value) set('seenAt', new Date(`${ev.target.value}T21:00`).getTime());
  };
}

// Notes IMDb, Rotten Tomatoes et Allociné (presse, spectateurs), chargées après l'affichage.
// Palmarès (Wikidata via le serveur) : grandes récompenses en pastilles, détail repliable.
async function fillAwards(box, m, token) {
  const r = await getJson(`/api/awards?${titleQuery(m)}`).catch(() => null);
  if (token !== titleToken || !box.isConnected) return;
  const families = r?.families || [];
  if (!families.length) return box.remove();
  const short = (label) => label.replace(/^(Oscar|César) du /, '');
  const chip = (f) => {
    const text = f.count > 1
      ? `${f.count} ${f.label}${f.headline && f.id !== 'palme' ? `, dont ${short(f.headline)}` : ''}`
      : `${f.headline || f.label}${f.year ? ` ${f.year}` : ''}`;
    return `<span class="award${['palme', 'oscar', 'cesar', 'lion', 'ours'].includes(f.id) ? ' major' : ''}">${esc(text)}</span>`;
  };
  const shown = families.slice(0, 4);
  const rest = families.slice(4).reduce((n, f) => n + f.count, 0) + (r.others || 0);
  box.innerHTML = `<div class="award-chips">${icon('award', 'award-icon')}${shown.map(chip).join('')}
      ${rest ? `<span class="award more">+${rest} autre${rest > 1 ? 's' : ''} prix</span>` : ''}
      <button type="button" class="link award-toggle" aria-expanded="false">Détail</button></div>
    <ul class="award-list" hidden>${families.map((f) => f.items.map((it) => `<li>${esc(it.label)}${it.year ? `<small>${it.year}</small>` : ''}</li>`).join('')).join('')}
      <li class="award-src"><small>Source : Wikidata (peut être incomplet)${r.others ? ` · ${plural(r.others, 'autre prix', 'autres prix')} non listé${r.others > 1 ? 's' : ''}` : ''}</small></li></ul>`;
  const btn = box.querySelector('.award-toggle');
  btn.onclick = () => {
    const list = box.querySelector('.award-list');
    list.hidden = !list.hidden;
    btn.setAttribute('aria-expanded', String(!list.hidden));
    btn.textContent = list.hidden ? 'Détail' : 'Masquer';
  };
  box.hidden = false;
}

// Origines (Wikidata via le serveur) : « D'après le roman… » sous les prix, autres versions plus bas.
const elide = (word) => (/^[aeiouyéèêàâîôûh]/i.test(word) ? `d'${word}` : `de ${word}`);
async function fillOrigins(body, m, token) {
  const r = await getJson(`/api/origins?${titleQuery(m)}`).catch(() => null);
  if (token !== titleToken || !r) return;
  const line = body.querySelector('.origin-line');
  if (r.sources.length && line) {
    const src = (s) => {
      const name = s.id ? `<button type="button" class="link" data-open-media="${s.media}" data-open-id="${s.id}">${esc(s.label)}</button>` : `<i>${esc(s.label)}</i>`;
      const kind = s.kind && !/^(œuvre|oeuvre|work)/i.test(s.kind) ? `, ${esc(s.kind)}` : '';
      return `${name}${kind}${s.author ? ` ${esc(elide(s.author))}` : ''}${s.year ? ` (${s.year})` : ''}`;
    };
    line.innerHTML = `D'après ${r.sources.slice(0, 3).map(src).join(' et ')}`;
    line.hidden = false;
    line.onclick = (e) => {
      const b = e.target.closest('[data-open-id]');
      if (b) openTitle(b.dataset.openMedia, Number(b.dataset.openId));
    };
  }
  const sec = body.querySelector('#origins');
  const others = [...r.derived.map((x) => ({ ...x, rel: 'derived' })), ...r.siblings.map((x) => ({ ...x, rel: 'sibling' }))]
    .filter((x) => !(x.media === m.media && x.id === m.id)).slice(0, 18);
  if (!sec || !others.length) return;
  const items = [];
  await mapLimit(others, 6, async (o) => {
    const d = await detailsWithProviders(o.media, o.id).catch(() => null);
    // Les suites d'une même saga sont déjà affichées dans la section Saga.
    if (!d || (m.belongs_to_collection && d.belongs_to_collection?.id === m.belongs_to_collection.id)) return;
    const t = norm({ ...d, genre_ids: (d.genres || []).map((g) => g.id) }, o.media);
    t._role = o.rel === 'derived' ? (o.media === 'tv' ? 'Série dérivée' : 'Adaptation') : (o.media === 'tv' ? 'Série' : 'Autre version');
    t._avail = availability(await providersFor(t));
    items.push(t);
  });
  if (token !== titleToken || !sec.isConnected || !items.length) return;
  items.sort((a, b) => (a.release_date || '9999').localeCompare(b.release_date || '9999'));
  sec.innerHTML = `<h3 class="section-title">Autres versions</h3>
    <p class="note lead">${r.sources.length ? `Adaptations de la même œuvre et remakes.` : 'Remakes et œuvres dérivées.'} Source : Wikidata.</p>
    <div class="grid small"></div>`;
  renderGrid(sec.querySelector('.grid'), items);
  sec.hidden = false;
}

// « Fini à … » : recalculé chaque minute tant que la fiche est affichée.
let endsTimer = 0;
function tickEnds(body) {
  clearInterval(endsTimer);
  const el = body.querySelector('.ends');
  if (!el) return;
  endsTimer = setInterval(() => {
    if (!el.isConnected) return clearInterval(endsTimer);
    el.textContent = `Fini à ${endAt(new Date(), Number(el.dataset.runtime))}`;
  }, 30_000);
}

// Saga : tous les films de la collection TMDB, dans l'ordre de sortie, avec ma progression.
async function fillSaga(sec, m, token) {
  const c = await tmdb(`collection/${m.belongs_to_collection.id}`).catch(() => null);
  if (token !== titleToken || !sec.isConnected) return;
  const parts = (c?.parts || []).filter((x) => x.release_date || x.id === m.id)
    .sort((x, y) => (x.release_date || '9999').localeCompare(y.release_date || '9999'))
    .map((x) => norm(x, 'movie'));
  if (parts.length < 2) return sec.remove();
  const today = isoDay(0);
  const out = parts.filter((x) => x.release_date && x.release_date <= today);
  const seen = out.filter((x) => state.library[keyOf(x)]?.seen).length;
  const next = out.find((x) => !state.library[keyOf(x)]?.seen && x.id !== m.id);
  const upcoming = parts.find((x) => x.release_date > today);
  const status = [
    `${seen} sur ${out.length} vu${seen > 1 ? 's' : ''}`,
    next && seen ? `À voir ensuite : <button type="button" class="link" data-open="${next.id}">${esc(next.title)}</button>` : '',
    upcoming ? `Prochain : ${esc(upcoming.title)}, ${longDay(upcoming.release_date)}` : '',
  ].filter(Boolean).join('<span class="sep" aria-hidden="true">·</span>');
  const name = (c.name || '').replace(/\s*[-–:]\s*(la )?(saga|collection)$/i, '').replace(/^(saga|collection)\s*/i, '');
  sec.innerHTML = `<div class="track-head"><h3 class="section-title">Saga ${esc(name)}</h3>
      <div class="saga-bar" role="progressbar" aria-label="Films vus" aria-valuemin="0" aria-valuemax="${out.length}" aria-valuenow="${seen}"><span style="width:${out.length ? (seen / out.length) * 100 : 0}%"></span></div></div>
    <p class="saga-status">${status}</p>
    <div class="grid small"></div>`;
  sec.querySelector('.saga-status').onclick = (e) => {
    const id = e.target.closest('[data-open]')?.dataset.open;
    if (id) openTitle('movie', Number(id));
  };
  sec.hidden = false;
  await Promise.all(parts.map(async (x) => { x._avail = availability(await providersFor(x)); }));
  if (token !== titleToken || !sec.isConnected) return;
  renderGrid(sec.querySelector('.grid'), parts, { empty: '' });
}

// « Quand sur tes services ? » : film récent en salle, pas encore sur mes abonnements → dates au plus tôt.
function windowsHtml(m, a) {
  if (m.media !== 'movie' || a.mine.length) return '';
  const release = frenchTheatrical(m.release_dates, state.region);
  const services = (state.settings.providers || []).filter((p) => p.id > 0)
    .map((p) => ({ id: p.id, name: cleanName(p.name), free: isFree({ provider_id: p.id }) }));
  const rows = mediaWindows(release, services, isoDay(0));
  // Toutes les fenêtres déjà ouvertes : rien à annoncer.
  if (!rows.some((w) => !w.open)) return '';
  const date = (iso) => new Date(`${iso}T12:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
  return `<div class="windows">
      <h4>Quand sur tes services ?</h4>
      <ol class="timeline">${rows.map((w) => `<li class="${w.open ? 'open' : ''}">
        <span class="tl-dot" aria-hidden="true"></span>
        <span class="row-text"><b>${esc(w.label)}</b><small>${w.open
          ? `Possible depuis le ${date(w.date)}${w.id === 'vod' ? '' : ', pas encore au catalogue'}`
          : `Au plus tôt le ${date(w.date)}`}</small></span>
        <span class="tl-delay">${w.months} mois</span></li>`).join('')}</ol>
      <p class="note">Estimation d'après la chronologie des médias (sortie en salle le ${date(release)}). Seulement si la plateforme a acheté les droits du film.</p>
    </div>`;
}

async function fillScores(box, m, token) {
  const r = await getJson(`/api/ratings?${titleQuery(m)}`).catch(() => ({}));
  if (token !== titleToken) return;
  const score = (value, label, href) => (href
    ? `<a class="score" target="_blank" rel="noopener" href="${esc(href)}"><b>${value}</b><span>${label}</span></a>`
    : `<span class="score"><b>${value}</b><span>${label}</span></span>`);
  const allo = r.allocine;
  const items = [
    r.imdb?.score && score(note(r.imdb.score), `IMDb${r.imdb.votes ? ` · ${compact(r.imdb.votes)}` : ''}`, r.imdbId && `https://www.imdb.com/title/${r.imdbId}`),
    r.rt?.score != null && score(`${Math.round(r.rt.score)} %`, `Rotten Tomatoes${r.rt.fresh ? ' · Frais' : ''}`),
    allo?.press?.score && score(`${note(allo.press.score)}/5`, `Presse Allociné${allo.press.count ? ` · ${allo.press.count}` : ''}`, allo.url),
    allo?.users?.score && score(`${note(allo.users.score)}/5`, `Spectateurs Allociné${allo.users.count ? ` · ${compact(allo.users.count)}` : ''}`, allo.url),
  ].filter(Boolean);
  if (!items.length) return box.remove();
  box.innerHTML = items.join('');
  box.hidden = false;
}

// Comparateur location / achat : chaque offre avec son prix, la moins chère en tête.
function pricesHtml(prices, rentBuy, fallback) {
  const known = new Map(rentBuy.map((pr) => [pr.provider_id, pr]));
  const col = (type, label) => {
    const list = prices.filter((x) => x.type === type && x.price > 0 && Number.isFinite(x.price)).sort((x, y) => x.price - y.price);
    if (!list.length) return '';
    return `<div class="price-col"><h5>${label}</h5><ol class="rows">${list.map((x, i) => {
      const pr = known.get(x.id);
      const qs = x.qualities || [];
      const quality = new Set(qs.map((q) => q.price)).size > 1
        ? qs.map((q) => `${q.quality} ${euro(q.price, x.currency)}`).join(' · ')
        : qs.map((q) => q.quality).join(', ');
      const best = i === 0 && list.length > 1;
      return `<li><a class="row price${best ? ' best' : ''}" target="watch" href="${esc(x.url || fallback)}">
        ${pr ? `<img class="row-logo" src="${logoSrc(pr)}" alt="">` : `<span class="row-logo ph">${esc(initials(x.name))}</span>`}
        <span class="row-text" data-spec="${x.id}"><b>${esc(cleanName(x.name))}</b><small>${[best ? 'Le moins cher' : '', esc(quality)].filter(Boolean).join(' · ')}</small></span>
        <span class="price-amount">${euro(x.price, x.currency)}</span></a></li>`;
    }).join('')}</ol></div>`;
  };
  const cols = col('rent', 'Location') + col('buy', 'Achat');
  return cols ? `<div class="group prices" id="rent-group"><h4>Location ou achat</h4><div class="price-cols">${cols}</div><p class="note">Souvent en VO, HD et 4K. Prix constatés par JustWatch.</p></div>` : '';
}

// Départ annoncé d'un de mes abonnements + comparateur de prix, une fois la réponse JustWatch arrivée.
// Langues et qualité d'une offre (JustWatch) : « VF · VOST · 4K · Dolby Vision ». Listes vides : la plateforme
// ne publie pas ses langues (Netflix, Canal+) ; on n'affiche alors que la qualité.
function specLabel(s, m, { quality = true } = {}) {
  if (!s) return '';
  const orig = m.original_language;
  const foreign = orig && orig !== 'fr';
  const vo = foreign && s.audio.includes(orig);
  return [
    foreign && s.audio.includes('fr') ? 'VF' : '',
    vo ? (s.subs.includes('fr') ? 'VOST' : 'VO') : '',
    quality ? s.quality : '',
    s.hdr,
    s.atmos ? 'Dolby Atmos' : '',
  ].filter(Boolean).join(' · ');
}

function fillOffers(body, m, a, full) {
  const mine = new Set(myProviderIds());
  // Un même service peut avoir plusieurs ids (Prime Video, Prime Video avec pub) : une ligne par nom et date.
  const leaving = [...new Map((full.leaving || []).filter((l) => mine.has(l.id))
    .map((l) => [`${cleanName(l.name)}|${l.until}`, l])).values()].sort((x, y) => x.until.localeCompare(y.until));
  const slot = body.querySelector('.leaving-slot');
  if (slot && leaving.length) {
    slot.innerHTML = leaving.map((l) => `<p class="note warn">${icon('clock')}Quitte ${esc(cleanName(l.name))} le ${longDay(l.until)}</p>`).join('');
  }
  const group = body.querySelector('#rent-group');
  if (group && full.prices?.length) {
    const html = pricesHtml(full.prices, a.rentBuy, a.link || '#');
    if (html) group.outerHTML = html;
  }
  const specs = new Map((full.specs || []).map((s) => [s.id, s]));
  if (!specs.size) return;
  for (const el of body.querySelectorAll('.where-grid .row[data-pid] .row-text, .where-grid .row-text[data-spec]')) {
    const id = Number(el.dataset.spec || el.closest('[data-pid]').dataset.pid);
    const text = specLabel(specs.get(id), m, { quality: !el.dataset.spec });
    if (text && !el.querySelector('.specs')) el.insertAdjacentHTML('beforeend', `<small class="specs">${esc(text)}</small>`);
  }
}

// Coulisses : budget → recettes (TMDB) et extraits de l'article Wikipédia FR (production, tournage, accueil…).
const bigMoney = (n) => (n >= 1e9 ? `${(n / 1e9).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} Md$`
  : n >= 1e6 ? `${(n / 1e6).toLocaleString('fr-FR', { maximumFractionDigits: n < 1e7 ? 1 : 0 })} M$`
    : `${Math.max(1, Math.round(n / 1e3)).toLocaleString('fr-FR')} k$`);
async function fillBehind(sec, m, token) {
  const r = await getJson(`/api/behind?${titleQuery(m)}`).catch(() => null);
  if (token !== titleToken || !sec?.isConnected) return;
  // Montants TMDB : ignorés s'ils sont manifestement faux (quelques dollars saisis à la place de millions).
  const budget = m.media !== 'tv' && m.budget >= 1000 ? m.budget : 0;
  const revenue = m.media !== 'tv' && m.revenue >= 1000 ? m.revenue : 0;
  const parts = r?.sections || [];
  if (!parts.length && !budget && !revenue) return;
  const ratio = budget && revenue ? revenue / budget : 0;
  const money = budget || revenue ? `<div class="bh-money">
      ${budget ? `<div><small>Budget</small><b>${bigMoney(budget)}</b></div>` : ''}
      ${budget && revenue ? '<span class="bh-arrow" aria-hidden="true">→</span>' : ''}
      ${revenue ? `<div><small>Recettes mondiales</small><b>${bigMoney(revenue)}</b></div>` : ''}
      ${ratio ? `<span class="bh-ratio${ratio < 1 ? ' down' : ''}" title="Recettes divisées par le budget">×${ratio.toLocaleString('fr-FR', { maximumFractionDigits: ratio < 10 ? 1 : 0 })}</span>` : ''}
    </div>` : '';
  const anchor = (title) => `${r.url}#${encodeURIComponent(title.replace(/ /g, '_'))}`;
  const html = parts.map((s) => `<details class="bh-part"><summary>${esc(s.title)}</summary><div class="bh-text">
      ${s.blocks.map((b) => `${b.heading ? `<h4>${esc(b.heading)}</h4>` : ''}${b.paras.map((x) => `<p>${esc(x)}</p>`).join('')}`).join('')}
      ${s.more ? `<a class="bh-more" target="_blank" rel="noopener" href="${esc(anchor(s.title))}">Lire la suite sur Wikipédia${icon('arrow-up-right')}</a>` : ''}
    </div></details>`).join('');
  const src = [
    parts.length ? `Extraits de l'article <a target="_blank" rel="noopener" href="${esc(r.url)}">Wikipédia</a>, licence CC BY-SA` : '',
    budget || revenue ? 'montants TMDB, en dollars de l\'époque' : '',
  ].filter(Boolean).join(' · ');
  sec.innerHTML = `<h3 class="section-title">Coulisses</h3>${money}${html ? `<div class="bh-parts">${html}</div>` : ''}
    <p class="note bh-src">${src.charAt(0).toUpperCase()}${src.slice(1)}.</p>`;
  sec.hidden = false;
}

// Bande originale : album Deezer avec extraits de 30 s quand on le trouve, sinon recherches sur les services de musique.
let boAudio = null;
$('#modal').addEventListener('close', () => boAudio?.pause());
const mmss = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
function boPlaying(btn, on) {
  btn.setAttribute('aria-pressed', String(on));
  btn.innerHTML = icon(on ? 'pause' : 'play');
}
async function fillSoundtrack(box, m, composers, token) {
  boAudio?.pause();
  const qs = titleQuery(m);
  if (composers.length) qs.set('composers', composers.join(','));
  const r = await getJson(`/api/soundtrack?${qs}`).catch(() => null);
  if (token !== titleToken || !box?.isConnected) return;
  const album = r?.album;
  const q = encodeURIComponent(`${m.original_title || m.title} soundtrack`);
  const links = [
    album ? null : ['Deezer', `https://www.deezer.com/search/${q}`],
    ['Spotify', `https://open.spotify.com/search/${q}`],
    ['Apple Music', `https://music.apple.com/fr/search?term=${q}`],
    ['YouTube Music', `https://music.youtube.com/search?q=${q}`],
  ].filter(Boolean).map(([label, href]) => `<a target="_blank" rel="noopener" href="${esc(href)}">${label}${icon('arrow-up-right')}</a>`).join('');
  box.innerHTML = album ? `<div class="bo-head">
      ${album.cover ? `<img class="bo-cover" src="${esc(album.cover)}" alt="" loading="lazy">` : ''}
      <div class="bo-title"><small>Bande originale</small><b>${esc(album.title)}</b><span>${esc([album.artist, album.count ? plural(album.count, 'titre') : ''].filter(Boolean).join(' · '))}</span></div>
      <a class="btn small" target="_blank" rel="noopener" href="${esc(album.link)}">Deezer${icon('arrow-up-right')}</a>
    </div>
    ${album.tracks.length ? `<ol class="bo-tracks">${album.tracks.map((t, i) => `<li>
      ${t.preview ? `<button type="button" class="bo-play" data-src="${esc(t.preview)}" aria-label="Extrait de 30 secondes : ${esc(t.title)}" aria-pressed="false">${icon('play')}</button>` : `<span class="bo-n">${i + 1}</span>`}
      <span class="bo-name">${esc(t.title)}</span><small>${t.duration ? mmss(t.duration) : ''}</small></li>`).join('')}</ol>` : ''}
    <nav class="bo-links" aria-label="Écouter ailleurs"><span>Aussi sur</span>${links}</nav>`
    : `<nav class="bo-links" aria-label="Chercher la bande originale"><span>Écouter la BO</span>${links}</nav>`;
  box.onclick = (e) => {
    const btn = e.target.closest('.bo-play');
    if (!btn) return;
    const on = btn.getAttribute('aria-pressed') === 'true';
    box.querySelectorAll('.bo-play[aria-pressed="true"]').forEach((b) => boPlaying(b, false));
    boAudio ||= new Audio();
    if (on) return boAudio.pause();
    boAudio.src = btn.dataset.src;
    boAudio.onended = () => boPlaying(btn, false);
    boAudio.play().then(() => boPlaying(btn, true)).catch(() => toast('Extrait indisponible'));
  };
  box.hidden = false;
}

// Choix de la ville (séances, cinémas) : autocomplétion Allociné ou position de l'appareil.
function cityForm(box, done, note = 'Choisis ta ville pour voir les séances près de chez toi.') {
  box.innerHTML = `<form class="st-city" role="search">
      <label class="field">${icon('pin')}<input type="search" placeholder="Ta ville" aria-label="Ville pour les séances" autocomplete="off"></label>
      ${'geolocation' in navigator ? `<button type="button" class="btn small st-geo">${icon('locate')}Autour de moi</button>` : ''}
    </form>
    <p class="note st-city-note">${note}</p>`;
  const input = box.querySelector('input');
  const msg = box.querySelector('.st-city-note');
  const set = (c) => {
    state.settings.city = { id: c.id, name: c.name };
    delete state.settings.theater;
    saveSettings();
    done();
  };
  box.querySelector('form').onsubmit = (e) => e.preventDefault();
  autocomplete(input, {
    search: (q) => getJson(`/api/cities?q=${encodeURIComponent(q)}`).then((d) => d.cities || []),
    render: (c) => `<span><b>${esc(c.name)}</b><small>${esc(c.zip || '')}</small></span>`,
    pick: set,
  });
  box.querySelector('.st-geo')?.addEventListener('click', (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    msg.textContent = 'Localisation…';
    const fail = (text) => { btn.disabled = false; msg.textContent = text; };
    navigator.geolocation.getCurrentPosition(async ({ coords }) => {
      const d = await getJson(`/api/cities?lat=${coords.latitude.toFixed(4)}&lon=${coords.longitude.toFixed(4)}`).catch(() => ({}));
      if (d.city) set(d.city);
      else fail('Ville introuvable à cette position : tape son nom.');
    }, () => fail('Position indisponible : tape le nom de ta ville.'), { timeout: 10_000, maximumAge: 3600_000 });
  });
  return input;
}

// Séances (Allociné) : ville mémorisée dans les réglages, 7 jours, VF / VO.
// ─── Séances : menu Réserver / Ajouter à l'agenda ───────────────────────────

const cardLabel = () => CARDS.find((c) => c.id === state.settings.card)?.label;
const cardBadge = (name) => (state.settings.card && cardAccepts(state.settings.card, name)
  ? `<span class="card-badge" title="${esc(cardLabel())}">${icon('ticket')}Inclus avec ta carte</span>` : '');

// Horaire cliquable : les infos de l'évènement voyagent dans les data-*.
function timeButton(x, { title, place, minutes }) {
  const label = [x.version, x.format].filter(Boolean).join(' · ');
  return `<button type="button" class="time" aria-haspopup="menu" data-at="${esc(x.at)}" data-url="${esc(x.url || '')}" data-title="${esc(title)}" data-place="${esc(place)}" data-min="${Number(minutes) || ''}" data-version="${esc(label)}" aria-label="${esc(title)}, ${hhmm(x.at)}${label ? `, ${esc(label)}` : ''}"><b>${hhmm(x.at)}</b><small>${esc(label)}</small></button>`;
}

function closeTimeMenu() {
  const menu = document.querySelector('.time-menu');
  if (!menu) return;
  menu._origin?.setAttribute('aria-expanded', 'false');
  menu.remove();
}

function openTimeMenu(btn) {
  const was = document.querySelector('.time-menu')?._origin;
  closeTimeMenu();
  if (was === btn) return;
  const d = btn.dataset;
  const start = new Date(d.at);
  const minutes = Number(d.min) || 0;
  const day = start.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  const menu = document.createElement('div');
  menu.className = 'time-menu';
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', `Séance de ${hhmm(d.at)}`);
  menu.innerHTML = `<p class="tm-head"><b>${esc(day)} · ${hhmm(d.at)}</b><small>${esc([d.version, minutes ? `fin vers ${endAt(start, minutes + 15)}` : ''].filter(Boolean).join(' · '))}</small></p>
    ${d.url ? `<a role="menuitem" class="tm-item" target="_blank" rel="noopener" href="${esc(d.url)}">${icon('ticket')}<span>Réserver</span>${icon('arrow-up-right')}</a>` : ''}
    <button type="button" role="menuitem" class="tm-item tm-ics">${icon('calendar')}<span>Ajouter à l'agenda</span></button>`;
  menu._origin = btn;
  // Dans la fiche (dialog modal), le menu doit rester dans la couche supérieure.
  (btn.closest('dialog') || document.body).append(menu);
  const r = btn.getBoundingClientRect();
  const w = menu.offsetWidth;
  const h = menu.offsetHeight;
  menu.style.left = `${Math.max(8, Math.min(r.left, innerWidth - w - 8))}px`;
  menu.style.top = `${r.bottom + 6 + h > innerHeight - 8 ? Math.max(8, r.top - h - 6) : r.bottom + 6}px`;
  btn.setAttribute('aria-expanded', 'true');
  menu.querySelector('.tm-ics').onclick = () => {
    // Durée + ~15 min de bandes-annonces ; 2 h par défaut si inconnue.
    const ics = toIcs({ title: d.title, start, minutes: minutes ? minutes + 15 : 120, location: d.place, url: d.url, description: [d.version, d.url && `Réserver : ${d.url}`].filter(Boolean).join('\n') });
    downloadIcs(ics, `${d.title} - ${d.at.slice(0, 10)} ${hhmm(d.at)}`);
    closeTimeMenu();
    toast('Séance ajoutée : ouvre le fichier pour l’enregistrer dans ton agenda');
  };
  menu.querySelector('.tm-item').focus({ preventScroll: true });
}

document.addEventListener('click', (e) => {
  const btn = e.target.closest('button.time[data-at]');
  if (btn) return openTimeMenu(btn);
  if (!e.target.closest('.time-menu')) closeTimeMenu();
  else if (e.target.closest('a.tm-item')) closeTimeMenu();
});
document.addEventListener('keydown', (e) => {
  const menu = document.querySelector('.time-menu');
  if (!menu || e.key !== 'Escape') return;
  e.preventDefault();
  e.stopPropagation();
  const origin = menu._origin;
  closeTimeMenu();
  origin?.focus();
}, true);
addEventListener('resize', closeTimeMenu);
document.addEventListener('scroll', closeTimeMenu, true);

function bindShowtimes(sec, m) {
  const body = sec.querySelector('.st-body');
  const st = { date: isoDay(0), version: 'all', token: 0 };
  const dayLabel = (d, i) => (i === 0 ? 'Auj.' : i === 1 ? 'Demain' : new Date(`${d}T12:00`).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric' }));

  const pickCity = () => {
    st.token++;
    cityForm(body, () => load());
  };

  const load = async () => {
    const city = state.settings.city;
    if (!city) return pickCity();
    const t = ++st.token;
    const days = Array.from({ length: 7 }, (_, i) => isoDay(i));
    body.innerHTML = `<div class="st-head">
        <div class="st-days" role="group" aria-label="Jour">${days.map((d, i) => `<button type="button" class="pill${d === st.date ? ' on' : ''}" data-date="${d}" aria-pressed="${d === st.date}">${dayLabel(d, i)}</button>`).join('')}</div>
        <div class="st-tools">
          <div class="seg small" role="group" aria-label="Version">${[['all', 'Toutes'], ['VF', 'VF'], ['VO', 'VO']].map(([v, l]) => `<button type="button" data-version="${v}" class="${st.version === v ? 'active' : ''}" aria-pressed="${st.version === v}">${l}</button>`).join('')}</div>
          <button type="button" class="link st-change" title="Changer de ville">${icon('pin')}${esc(city.name)}</button>
        </div>
      </div>
      <div class="st-list" aria-live="polite"><div class="sk sk-line"></div><div class="sk sk-line short"></div></div>`;
    body.querySelector('.st-days').onclick = (e) => {
      const d = e.target.closest('[data-date]')?.dataset.date;
      if (d && d !== st.date) { st.date = d; load(); }
    };
    body.querySelector('.st-tools .seg').onclick = (e) => {
      const v = e.target.closest('[data-version]')?.dataset.version;
      if (v && v !== st.version) { st.version = v; load(); }
    };
    body.querySelector('.st-change').onclick = () => { delete state.settings.city; saveSettings(); pickCity(); body.querySelector('input')?.focus(); };

    const q = titleQuery(m);
    q.set('city', city.id);
    q.set('date', st.date);
    const d = await getJson(`/api/showtimes?${q}`).catch(() => ({ theaters: [], error: 'réseau' }));
    if (t !== st.token || !sec.isConnected) return;
    const now = Date.now() - 5 * 60_000;
    const keep = (x) => (st.version === 'all' || x.version.startsWith(st.version)) && new Date(x.at).getTime() > now;
    const theaters = (d.theaters || []).map((th) => ({ ...th, times: th.times.filter(keep) })).filter((th) => th.times.length);
    const list = body.querySelector('.st-list');
    const allo = d.url ? `<a class="more-link" target="_blank" rel="noopener" href="${esc(d.url)}">Toutes les séances sur Allociné${icon('arrow-up-right')}</a>` : '';
    if (!theaters.length) {
      const next = d.nextDate && d.nextDate > st.date && days.includes(d.nextDate.slice(0, 10))
        ? ` <button type="button" class="link st-next" data-date="${d.nextDate.slice(0, 10)}">Prochaines séances le ${longDay(d.nextDate)}</button>`
        : d.nextDate && d.nextDate > st.date ? ` Prochaines séances le ${longDay(d.nextDate)}.` : '';
      const why = d.unknown ? 'Film introuvable sur Allociné.' : d.error ? 'Séances indisponibles pour le moment.' : `Aucune séance ce jour-là près de ${esc(city.name)}.`;
      list.innerHTML = `<p class="note">${why}${next}</p>${allo}`;
      list.querySelector('.st-next')?.addEventListener('click', (e) => { st.date = e.target.dataset.date; load(); });
      return;
    }
    const card = state.settings.card;
    list.innerHTML = sortByCard(theaters, card, (th) => th.theater.name).map((th) => {
      const place = [th.theater.name, th.theater.address, th.theater.city].filter(Boolean).join(', ');
      return `<div class="theater">
        <div class="theater-name"><b>${esc(th.theater.name)}</b><small>${esc([th.theater.address, th.theater.city].filter(Boolean).join(', '))}</small>${cardBadge(th.theater.name)}</div>
        <div class="times">${th.times.map((x) => timeButton(x, { title: m.title, place, minutes: m.runtime })).join('')}</div>
      </div>`;
    }).join('') + allo;
  };
  load();
}

// « Ajouter à une liste » : une case par liste, création à la volée.
function bindListPicker(body, m) {
  const btn = body.querySelector('.add-list');
  const box = body.querySelector('.list-picker');
  if (!btn || !box) return;
  const mark = () => {
    const n = Object.values(state.lists).filter((l) => inList(l, m)).length;
    btn.classList.toggle('on', n > 0);
    btn.setAttribute('aria-expanded', String(!box.hidden));
  };
  const draw = () => {
    const lists = sortedLists();
    box.innerHTML = `<div class="lp-head"><h4>Ajouter à une liste</h4><button type="button" class="icon-btn lp-close" aria-label="Fermer">${icon('close')}</button></div>
      ${lists.length ? `<div class="lp-rows">${lists.map((l) => `<label class="lp-row">
        <input type="checkbox" class="switch" value="${l.id}" ${inList(l, m) ? 'checked' : ''}>
        <span>${esc(l.name)}</span><small>${plural(l.items.length, 'titre')}</small></label>`).join('')}</div>` : '<p class="note">Aucune liste pour le moment.</p>'}
      <form class="lp-new"><input type="text" maxlength="80" placeholder="Nouvelle liste" aria-label="Nom de la nouvelle liste" required>
        <button class="btn" type="submit">${icon('plus')}Créer</button></form>`;
    box.querySelectorAll('.lp-row input').forEach((c) => {
      c.onchange = () => {
        toggleInList(c.value, m, c.checked);
        const list = state.lists[c.value];
        c.closest('.lp-row').querySelector('small').textContent = plural(list.items.length, 'titre');
        announce(c.checked ? `Ajouté à ${list.name}` : `Retiré de ${list.name}`);
        mark();
      };
    });
    box.querySelector('.lp-close').onclick = () => { box.hidden = true; mark(); btn.focus(); };
    box.querySelector('.lp-new').onsubmit = (e) => {
      e.preventDefault();
      const input = e.target.querySelector('input');
      const name = input.value.trim();
      if (!name) return;
      createList(name, m);
      toast(`Ajouté à « ${name} ».`);
      draw();
      mark();
    };
  };
  btn.onclick = () => {
    box.hidden = !box.hidden;
    if (!box.hidden) {
      draw();
      box.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      box.querySelector('input')?.focus({ preventScroll: true });
    }
    mark();
  };
  mark();
}

// Suivi de série : épisodes vus par saison (progress), « Reprendre SxEy », série suivie (alertes).
function bindTracking(sec, m) {
  const key = keyOf(m);
  const seasons = (m.seasons || []).filter((s) => s.season_number > 0 && s.episode_count);
  const last = m.last_episode_to_air;
  const entry = () => state.library[key] || {};
  const seenIn = (n) => entry().progress?.[n] || [];
  // Épisodes déjà diffusés d'une saison.
  const aired = (s) => (!last ? s.episode_count
    : s.season_number < last.season_number ? s.episode_count
      : s.season_number === last.season_number ? last.episode_number : 0);
  const isAired = (sn, en) => !last || sn < last.season_number || (sn === last.season_number && en <= last.episode_number);

  // Dernier épisode vu (le plus loin dans la série) ; null si rien de vu.
  const lastSeen = () => {
    let at = null;
    for (const s of seasons) { const eps = seenIn(s.season_number); if (eps.length) at = { s: s.season_number, e: Math.max(...eps) }; }
    return at;
  };
  // Épisode suivant le dernier vu ; 'done' si tout ce qui est diffusé est vu ; null si rien de vu.
  const resumeOf = () => {
    const at = lastSeen();
    if (!at) return null;
    const cur = seasons.find((x) => x.season_number === at.s);
    const nextSeason = seasons.find((x) => x.season_number > at.s);
    const next = at.e < cur.episode_count ? { s: at.s, e: at.e + 1 } : nextSeason ? { s: nextSeason.season_number, e: 1 } : null;
    return next && isAired(next.s, next.e) ? next : 'done';
  };

  const status = () => {
    const r = resumeOf();
    const nx = m.next_episode_to_air;
    const parts = [];
    if (r === 'done') parts.push(`${icon('check')}<b>À jour</b>`);
    else if (r) parts.push(`<b>Reprendre ${epCode(r.s, r.e)}</b>`);
    if (nx?.air_date) parts.push(`Prochain épisode ${epCode(nx.season_number, nx.episode_number)} le ${longDay(nx.air_date)}`);
    const el = sec.querySelector('.track-status');
    el.innerHTML = parts.join('<span class="sep" aria-hidden="true">·</span>');
    el.hidden = !parts.length;
    recap(r && r !== 'done' ? lastSeen() : null);
    binge();
    sec.querySelectorAll('.season').forEach((b) => {
      const s = seasons.find((x) => x.season_number === Number(b.dataset.season));
      const n = seenIn(s.season_number).length;
      b.querySelector('.season-seen').textContent = !n ? '' : n >= s.episode_count ? 'Vue' : `${n}/${s.episode_count} vus`;
      b.classList.toggle('done', n > 0 && n >= aired(s));
    });
  };

  // « Précédemment dans… » : rappel jusqu'au dernier épisode vu, chargé à l'ouverture (l'IA met ~20 s la 1re fois).
  const recapEl = sec.querySelector('.prev-recap');
  let recapAt = '';
  let recapToken = 0;
  const loadRecap = async () => {
    const [s, e] = recapAt.split(':').map(Number);
    const box = recapEl.querySelector('.prev-recap-body');
    const t = ++recapToken;
    box.dataset.at = recapAt;
    box.innerHTML = `<p class="note">Rappel en préparation…</p><div class="sk sk-line"></div><div class="sk sk-line"></div><div class="sk sk-line short"></div>`;
    const d = await getJson(`/api/recap?id=${m.id}&s=${s}&e=${e}`).catch(() => null);
    if (t !== recapToken || !sec.isConnected) return;
    const upto = epCode(s, e);
    const eps = d?.last?.length ? `<h4>${d.text ? 'Derniers épisodes vus' : 'Tes derniers épisodes'}</h4>
      <ol class="prev-recap-eps">${d.last.map((x) => `<li><b>${esc(x.code)}${x.name ? ` · ${esc(x.name)}` : ''}</b><span>${esc(x.overview)}</span></li>`).join('')}</ol>` : '';
    box.innerHTML = !d || d.error ? '<p class="note">Rappel indisponible pour le moment.</p>'
      : !d.text && !eps ? '<p class="note">Pas de résumé disponible pour ces épisodes.</p>'
        : `${d.text ? d.text.split(/\n+/).map((x) => `<p class="prev-recap-text">${esc(x)}</p>`).join('') : ''}${eps}
          <p class="note">${d.text ? `Rédigé par l'IA (${esc(d.model || d.engine)}) d'après les résumés TMDB, sans rien après ${upto} : peut contenir des erreurs.`
            : "Résumés TMDB. Pour un rappel rédigé, lance l'IA gratuite (voir README)."}</p>`;
  };
  const recap = (at) => {
    recapEl.hidden = !at;
    if (!at) return;
    const key = `${at.s}:${at.e}`;
    recapEl.querySelector('summary small').textContent = `jusqu'à ${epCode(at.s, at.e)}`;
    if (key === recapAt) return;
    recapAt = key;
    if (recapEl.open) loadRecap();
  };
  recapEl.addEventListener('toggle', () => {
    if (recapEl.open && recapEl.querySelector('.prev-recap-body').dataset.at !== recapAt) loadRecap();
  });

  // Finir la série : épisodes diffusés restant à voir, rythme choisi (épisodes par soir), dernier soir.
  const binge = () => {
    const el = sec.querySelector('.binge');
    const left = seasons.reduce((n, s) => n + Math.max(0, aired(s) - seenIn(s.season_number).filter((e) => e <= aired(s)).length), 0);
    const pace = state.settings.pace || 2;
    const minutes = m.episode_run_time?.[0] || last?.runtime || 0;
    const plan = bingePlan(left, pace, isoDay(0), minutes);
    el.hidden = !plan || (resumeOf() === null && !entry().follow && left > 60);
    if (el.hidden) return;
    const end = plan.nights === 1 ? 'fini ce soir' : plan.nights === 2 ? 'fini demain' : `fini le ${longDay(plan.end).replace(/ \d{4}$/, '').replace(/\.$/, '')}`;
    el.innerHTML = `${resumeOf() === null ? 'Pour tout voir :' : 'Il te reste'} ${plural(left, 'épisode')}${plan.hours ? ` (environ ${plan.hours} h)` : ''}.
      <label>À <select class="select small pace" aria-label="Épisodes par soir">${[1, 2, 3, 4].map((n) => `<option value="${n}" ${n === pace ? 'selected' : ''}>${n}</option>`).join('')}</select> par soir,</label> ${end}.`;
    el.querySelector('.pace').onchange = (e) => {
      state.settings.pace = Number(e.target.value);
      saveSettings();
      binge();
    };
  };

  const save = (season, eps) => {
    const progress = { ...(entry().progress || {}) };
    const wasSeen = !!entry().seen;
    progress[season] = [...new Set(eps)].sort((x, y) => x - y);
    if (!progress[season].length) delete progress[season];
    setLib(m, { progress });
    const e = state.library[key];
    if (e) {
      const r = resumeOf();
      e.resume = r && r !== 'done' ? epCode(r.s, r.e) : null;
      const all = seasons.every((s) => seenIn(s.season_number).length >= aired(s));
      if (all && ['Ended', 'Canceled'].includes(m.status) && !wasSeen) {
        setLib(m, { seen: true });
        toast(`${m.title} : série terminée, marquée comme vue.`);
      }
    }
    status();
  };

  let epToken = 0;
  const showSeason = async (n) => {
    sec.querySelectorAll('.season').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.season) === n)));
    const box = sec.querySelector('.episodes');
    const t = ++epToken;
    box.innerHTML = '<div class="sk sk-line"></div><div class="sk sk-line"></div><div class="sk sk-line short"></div>';
    const d = await tmdb(`tv/${m.id}/season/${n}`).catch(() => null);
    if (t !== epToken || !sec.isConnected) return;
    if (!d) { box.innerHTML = '<p class="note">Épisodes indisponibles pour le moment.</p>'; return; }
    const today = isoDay(0);
    const eps = d.episodes || [];
    const out = (ep) => !ep.air_date || ep.air_date > today;
    const airedEps = eps.filter((ep) => !out(ep)).map((ep) => ep.episode_number);
    box.innerHTML = `<div class="ep-head"><b>${esc(d.name || `Saison ${n}`)}</b>
        ${airedEps.length ? '<button type="button" class="btn small all-season"></button>' : ''}</div>
      <ol class="ep-list">${eps.map((ep) => `<li class="ep${out(ep) ? ' future' : ''}">
        <label>
          <input type="checkbox" value="${ep.episode_number}" ${out(ep) ? 'disabled' : ''} aria-label="Épisode ${ep.episode_number} vu">
          <span class="ep-num">${ep.episode_number}</span>
          <span class="ep-text"><b>${esc(ep.name || `Épisode ${ep.episode_number}`)}</b>
            <small>${[ep.air_date ? (out(ep) ? `Le ${longDay(ep.air_date)}` : longDay(ep.air_date)) : 'Date inconnue', ep.runtime ? `${ep.runtime} min` : ''].filter(Boolean).join(' · ')}</small></span>
        </label>
        ${out(ep) ? '' : `<button type="button" class="link upto" data-ep="${ep.episode_number}" title="Marquer vus jusqu'à cet épisode">Jusqu'ici</button>`}
      </li>`).join('')}</ol>`;
    const sync = () => {
      const seen = new Set(seenIn(n));
      box.querySelectorAll('.ep input').forEach((c) => { c.checked = seen.has(Number(c.value)); });
      const allBtn = box.querySelector('.all-season');
      if (allBtn) {
        const full = airedEps.every((x) => seen.has(x));
        allBtn.innerHTML = full ? 'Tout décocher' : `${icon('check')}Toute la saison`;
        allBtn.dataset.full = full;
      }
    };
    sync();
    box.onchange = (e) => {
      const c = e.target.closest('.ep input');
      if (!c) return;
      const cur = new Set(seenIn(n));
      if (c.checked) cur.add(Number(c.value)); else cur.delete(Number(c.value));
      save(n, [...cur]);
      sync();
    };
    box.onclick = (e) => {
      const upto = e.target.closest('.upto');
      const all = e.target.closest('.all-season');
      if (upto) {
        const ep = Number(upto.dataset.ep);
        save(n, [...seenIn(n), ...airedEps.filter((x) => x <= ep)]);
        announce(`Vus jusqu'à l'épisode ${ep}`);
      } else if (all) {
        save(n, all.dataset.full === 'true' ? [] : airedEps);
        announce(all.dataset.full === 'true' ? 'Saison décochée' : 'Saison marquée comme vue');
      } else return;
      sync();
    };
  };

  sec.querySelector('.follow input').onchange = (e) => {
    setLib(m, { follow: e.target.checked });
    announce(e.target.checked ? 'Série suivie : alertes nouvelles saisons et épisodes' : 'Série plus suivie');
  };
  sec.querySelector('.seasons').onclick = (e) => {
    const b = e.target.closest('.season');
    if (b) showSeason(Number(b.dataset.season));
  };
  // Saison affichée : celle à reprendre, sinon la dernière commencée, sinon la première.
  const r = resumeOf();
  const started = [...seasons].reverse().find((s) => seenIn(s.season_number).length);
  const first = r && r !== 'done' ? r.s : started ? started.season_number : seasons[0].season_number;
  status();
  showSeason(first);
}

async function openTitle(media = 'movie', id) {
  const token = ++titleToken;
  const modal = $('#modal');
  const body = $('#modal-body');
  body.innerHTML = '<div class="sk sk-hero"></div><div class="sheet-body"><div class="sk sk-title"></div><div class="sk sk-line"></div><div class="sk sk-line short"></div></div>';
  if (!modal.open) modal.showModal();
  body.scrollTop = 0;
  try {
    await renderTitle(token, media, id);
  } catch (err) {
    if (token === titleToken) body.innerHTML = `<p class="empty error">${esc(err.message)}</p>`;
  }
}

async function renderTitle(token, media, id) {
  const modal = $('#modal');
  const body = $('#modal-body');

  const tv = media === 'tv';
  const raw = await tmdb(`${media}/${id}`, {
    append_to_response: tv
      ? 'aggregate_credits,videos,recommendations,watch/providers,external_ids,keywords'
      : 'credits,videos,recommendations,watch/providers,release_dates,keywords',
    include_video_language: 'fr,en,null',
  });
  const m = norm(raw, media);
  const key = keyOf(m);
  rememberFeats(m, raw);
  signal(m, 'opens');
  const p = m['watch/providers']?.results?.[state.region] || {};
  providerCache.set(key, Promise.resolve(p));
  const linksP = linksFor(m);
  const a = availability(withArchive(withReplay(p, key), await archiveFor(m)));
  // Noms cliquables → page de la personne.
  const people = (list, max = 4) => [...new Map(list.map((c) => [c.id, c])).values()].slice(0, max)
    .map((c) => `<a class="person-link" href="#personne/${c.id}" data-person="${c.id}">${esc(c.name)}</a>`).join(', ');
  const line = (label, html) => (html ? `<div><dt>${label}</dt><dd>${html}</dd></div>` : '');
  const crew = (tv ? m.aggregate_credits?.crew?.map((c) => ({ ...c, job: c.jobs?.[0]?.job })) : m.credits?.crew) || [];
  const crewLine = (label, jobs) => line(label, people(crew.filter((c) => jobs.includes(c.job))));
  // Série : personnages + nombre d'épisodes.
  const cast = tv
    ? (m.aggregate_credits?.cast || []).slice(0, 15).map((c) => ({
      ...c, character: [c.roles?.[0]?.character, c.total_episode_count && `${c.total_episode_count} ép.`].filter(Boolean).join(' · '),
    }))
    : (m.credits?.cast || []).slice(0, 15);
  // Bandes-annonces YouTube (VF d'abord, puis teasers) : la 1re encore en ligne, vérifiée par le serveur.
  const vids = (m.videos?.results || []).filter((v) => v.site === 'YouTube' && /Trailer|Teaser/.test(v.type));
  const rank = (v) => (v.iso_639_1 === 'fr' ? 0 : 2) + (v.type === 'Trailer' ? 0 : 1);
  const trailerKeys = vids.sort((x, y) => rank(x) - rank(y)).map((v) => v.key).slice(0, 8);
  const trailer = trailerKeys.length
    ? await getJson(`/api/trailer?keys=${trailerKeys.join(',')}`).then((r) => r.key && { key: r.key }).catch(() => ({ key: trailerKeys[0] }))
    : null;
  const imdbId = tv ? m.external_ids?.imdb_id : m.imdb_id;
  // Liens directs : on attend un peu, sinon la fiche s'affiche avec les recherches et les liens sont posés à l'arrivée.
  let links = await Promise.race([linksP, new Promise((r) => setTimeout(r, 1500))]);

  if (token !== titleToken) return;
  ficheMovie = m;
  // Un seul onglet « watch » réutilisé pour les plateformes ; lecture dans l'app quand la source le permet (Cmd-clic : ouvrir le site).
  const host = (pr) => (viaOf(pr) === 'canal' ? 'Canal+' : cleanName(pr.provider_name));
  const playAttrs = (pr, embed) => (embed ? ` data-play="${esc(embed)}" data-title="${esc(`${m.title} · ${cleanName(pr.provider_name)}`)}"` : '');
  const rows = (list) => `<div class="rows">${list.map((pr) => {
    const embed = embedUrl(pr);
    const how = embed ? 'Lire ici' : viaOf(pr) === 'canal' ? 'Ouvrir dans Canal+' : 'Ouvrir le site';
    return `<a class="row" target="watch" href="${esc(watchUrl(pr, m, a.link, links))}" data-pid="${pr.provider_id}"${playAttrs(pr, embed)}>
      <img class="row-logo" src="${logoSrc(pr)}" alt="">
      <span class="row-text"><b>${esc(cleanName(pr.provider_name))}</b><small>${how}${pr.until ? ` · jusqu'au ${day(pr.until)}` : ''}</small></span>
      ${icon(embed ? 'play' : 'arrow-up-right', 'row-icon')}</a>`;
  }).join('')}</div>`;
  const group = (title, list, extra = '') => (list.length ? `<div class="group"><h4>${title}</h4>${rows(list)}${extra}</div>` : '');
  // Bouton principal : la meilleure offre chez moi (abonnement ou replay), sinon gratuite.
  const best = a.mine[0] || a.free[0];
  const bestEmbed = best && embedUrl(best);
  const cta = best
    ? `<a class="btn primary" target="watch" href="${esc(watchUrl(best, m, a.link, links))}" data-pid="${best.provider_id}" data-prov="${esc(host(best))}"${playAttrs(best, bestEmbed)}>${icon('play')}${bestEmbed ? 'Lire' : `Regarder sur ${esc(host(best))}`}</a>`
    : '';
  const listBtn = `<button type="button" class="btn icon-only add-list" title="Ajouter à une liste" aria-label="Ajouter à une liste" aria-expanded="false">${icon('list')}</button>`;
  // Séances : films sortis il y a moins de 3 mois ou annoncés dans les 4 prochains mois.
  const age = m.release_date ? (Date.now() - Date.parse(m.release_date)) / 864e5 : null;
  const onScreen = !tv && age != null && age > -120 && age < 90;
  const trailerBtn = trailer
    ? `<a class="btn trailer-btn${best ? '' : ' primary'}" target="_blank" rel="noopener" href="https://www.youtube.com/watch?v=${esc(trailer.key)}" data-play="https://www.youtube-nocookie.com/embed/${esc(trailer.key)}?autoplay=1" data-title="${esc(`Bande-annonce · ${m.title}`)}">${best ? '' : icon('play')}Bande-annonce</a>`
    : '';

  const years = tv
    ? `${year(m.first_air_date)}${m.status !== 'Returning Series' && year(m.last_air_date) !== year(m.first_air_date) ? `–${year(m.last_air_date)}` : m.status === 'Returning Series' ? '–' : ''}`
    : year(m.release_date);
  const facts = tv
    ? [
      TV_STATUS[m.status] || m.status,
      m.number_of_seasons && `${m.number_of_seasons} saison${m.number_of_seasons > 1 ? 's' : ''}`,
      m.number_of_episodes && `${m.number_of_episodes} épisodes`,
      m.episode_run_time?.[0] && `~${m.episode_run_time[0]} min / ép.`,
    ]
    : [m.runtime && runtime(m.runtime)];
  const seasons = tv ? (m.seasons || []).filter((s) => s.season_number > 0 && s.episode_count) : [];

  const meta = [
    m.vote_count ? `<span class="rating">${icon('star', 'star')}${note(m.vote_average)}<small>${plural(m.vote_count, 'vote')}</small></span>` : '',
    years,
    tv ? 'Série' : '',
    ...facts.filter(Boolean).map((f) => esc(f)),
    // Heure de fin si on lance maintenant (mise à jour à chaque minute tant que la fiche est ouverte).
    !tv && m.runtime ? `<span class="ends" data-runtime="${m.runtime}" title="Si tu le lances maintenant">Fini à ${endAt(new Date(), m.runtime)}</span>` : '',
    ...(m.genres || []).slice(0, 3).map((g) => esc(g.name)),
  ].filter(Boolean).join('<span class="sep" aria-hidden="true">·</span>');
  const archiveNote = a.free.some((x) => x.provider_id === -2)
    ? '<p class="note">Archive.org : domaine public aux États-Unis, souvent en VO sous-titrée anglais, qualité variable.</p>'
    : '';
  const anywhere = a.mine.length || a.free.length || a.otherSubs.length || a.rentBuy.length;
  const ext = (href, label, target = '_blank') => `<a target="${target}"${target === '_blank' ? ' rel="noopener"' : ''} href="${esc(href)}">${label}${icon('arrow-up-right')}</a>`;

  body.innerHTML = `
    <header class="hero${m.backdrop_path ? '' : ' no-art'}">
      ${m.backdrop_path ? `<img class="hero-img fade" fetchpriority="high" src="${img(m.backdrop_path, 'w1280')}" srcset="${img(m.backdrop_path, 'w780')} 780w, ${img(m.backdrop_path, 'w1280')} 1280w" sizes="(max-width: 800px) 100vw, 900px" alt="">` : ''}
      <div class="hero-content">
        <h2 class="hero-title">${esc(m.title)}</h2>
        <div class="hero-meta">${meta}</div>
        ${m.original_title && m.original_title !== m.title ? `<p class="original">${esc(m.original_title)}</p>` : ''}
        <div class="cta-row">${cta}${trailerBtn}${listBtn}${actionsHtml(key)}</div>
        <div class="rate-row"><span class="rate-label">Ta note</span>${raterHtml(key)}</div>
      </div>
    </header>
    <div class="sheet-body">
      <div class="list-picker" hidden></div>
      <section class="info">
        <div class="scores" hidden></div>
        <div class="awards" hidden></div>
        <p class="origin-line" hidden></p>
        <p class="overview">${esc(m.overview || 'Pas de synopsis en français.')}</p>
        <dl class="crew">
          ${tv ? line('Création', people(m.created_by || [])) : crewLine('Réalisation', ['Director'])}
          ${tv ? line('Chaîne', esc((m.networks || []).map((n) => n.name).join(', '))) : ''}
          ${tv ? '' : crewLine('Scénario', ['Screenplay', 'Writer', 'Novel', 'Story'])}
          ${crewLine('Musique', ['Original Music Composer'])}
          ${tv ? '' : crewLine('Image', ['Director of Photography'])}
        </dl>
        <div class="bo" hidden></div>
      </section>
      <section class="journal" data-jkey="${key}" hidden></section>
      <section class="pf-seen" data-jkey="${key}" hidden></section>
      <section>
        <h3 class="section-title">Où regarder</h3>
        <div class="leaving-slot"></div>
        ${!a.mine.length && anywhere ? '<p class="note lead">Pas inclus dans tes abonnements.</p>' : ''}
        ${anywhere ? `<div class="where-grid">
          ${group(a.paid.length ? 'Inclus dans tes abonnements' : 'En replay', a.mine)}
          ${group('Gratuit', a.free, archiveNote)}
          ${group('Sur d\'autres abonnements', a.otherSubs)}
          ${a.rentBuy.length ? `<div class="group" id="rent-group"><h4>Location ou achat</h4>${rows(a.rentBuy)}<p class="note">Souvent en VO, HD et 4K.</p></div>` : ''}
        </div>` : '<p class="note">Pas disponible en streaming en France pour le moment.</p>'}
        ${windowsHtml(m, a)}
        <nav class="ext-links" aria-label="Liens externes">
          ${a.link ? ext(a.link, 'Toutes les offres', 'watch') : ''}
          ${tv ? '' : ext(`https://letterboxd.com/tmdb/${m.id}`, 'Letterboxd')}
          ${imdbId ? ext(`https://www.imdb.com/title/${imdbId}`, 'IMDb') : ''}
          ${ext(`https://www.themoviedb.org/${media}/${m.id}`, 'TMDB')}
          ${ext(`https://www.senscritique.com/search?query=${encodeURIComponent(m.title)}`, 'SensCritique')}
          ${ext(titlePath(media, m.id, m.title), 'Page à partager')}
        </nav>
      </section>
      ${onScreen ? `<section id="showtimes">
        <h3 class="section-title">Au cinéma</h3>
        <div class="st-body"></div>
      </section>` : ''}
      ${m.belongs_to_collection ? '<section id="saga" hidden></section>' : ''}
      <section id="origins" hidden></section>
      ${seasons.length ? `<section class="track" id="track">
        <div class="track-head">
          <h3 class="section-title">Épisodes</h3>
          <label class="follow"><input type="checkbox" class="switch" ${state.library[key]?.follow ? 'checked' : ''}><span>Suivre la série</span></label>
        </div>
        <p class="track-status" hidden></p>
        <details class="prev-recap" hidden><summary><span>Précédemment dans <i>${esc(m.title)}</i></span><small></small></summary><div class="prev-recap-body"></div></details>
        <p class="binge" hidden></p>
        <div class="scroller seasons" role="group" aria-label="Saisons">${seasons.map((s) => `<button type="button" class="season" data-season="${s.season_number}" aria-pressed="false">
          ${s.poster_path ? `<img class="fade" loading="lazy" src="${img(s.poster_path, 'w185')}" alt="">` : `<span class="season-ph">${s.season_number}</span>`}
          <b>${esc(s.name)}</b>
          <small>${[year(s.air_date), `${s.episode_count} ép.`].filter(Boolean).join(' · ')}</small>
          <small class="season-seen"></small>
        </button>`).join('')}</div>
        <div class="episodes" id="episodes"></div>
      </section>` : ''}
      ${cast.length ? `<section>
        <h3 class="section-title">Distribution</h3>
        <div class="scroller">${cast.map((c) => `<a class="cast" href="#personne/${c.id}" data-person="${c.id}">
          ${c.profile_path ? `<img class="fade" loading="lazy" src="${img(c.profile_path, 'w185')}" alt="">` : `<span class="avatar-ph">${esc(initials(c.name))}</span>`}
          <b>${esc(c.name)}</b><small>${esc(c.character || '')}</small></a>`).join('')}</div>
      </section>` : ''}
      <section id="behind" hidden></section>
      <section>
        <h3 class="section-title">Dans le même style</h3>
        <div class="grid small" id="reco-grid">${skeletons(6)}</div>
      </section>
    </div>`;

  modal.setAttribute('aria-label', m.title);
  fadeIn(body);
  bindActions(body.querySelector('.cta-row'), m);
  bindRater(body.querySelector('.rate-row .rater'), m);
  body.querySelector('.trailer-btn')?.addEventListener('click', () => signal(m, 'trailer'));
  bindPlay(body);
  bindListPicker(body, m);
  fillScores(body.querySelector('.scores'), m, token);
  fillAwards(body.querySelector('.awards'), m, token);
  fillJournal(body.querySelector('.journal'));
  fillPeopleSeen(body.querySelector('.pf-seen'), m);
  fillOrigins(body, m, token);
  fillSoundtrack(body.querySelector('.bo'), m, [...new Set(crew.filter((c) => c.job === 'Original Music Composer').map((c) => c.name))].slice(0, 3), token);
  fillBehind($('#behind', body), m, token);
  if (m.belongs_to_collection) fillSaga($('#saga', body), m, token);
  tickEnds(body);
  if (onScreen) bindShowtimes($('#showtimes', body), m);
  if (seasons.length) bindTracking($('#track', body), m);
  linksFull(m).then((full) => { if (token === titleToken) fillOffers(body, m, a, full); });
  if (!links) {
    links = await linksP;
    if (token !== titleToken) return;
    const offers = new Map([...a.mine, ...a.free, ...a.otherSubs, ...a.rentBuy].map((pr) => [pr.provider_id, pr]));
    for (const el of body.querySelectorAll('[data-pid]')) {
      const pr = offers.get(Number(el.dataset.pid));
      if (pr) el.href = watchUrl(pr, m, a.link, links);
    }
  }

  fillSimilar($('#reco-grid', body), m, token);
}

// « Dans le même style » : recommandations TMDB (même public) mêlées aux titres qui partagent
// les mots-clés du titre (braquage, vengeance…) dans son genre principal. Sans la saga ni les
// « Je n'aime pas » ; les déjà vus seulement pour compléter. Dispo chez moi d'abord.
async function fillSimilar(grid, m, token) {
  const media = m.media;
  const recos = (m.recommendations?.results || []).map((r) => norm(r, media));
  const keywords = pickKeywords(m.keywords?.keywords || m.keywords?.results || []);
  const genre = m.genres?.[0]?.id;
  const [lists, saga] = await Promise.all([
    Promise.all(keywords.map((k) => tmdb(`discover/${media}`, {
      with_keywords: String(k.id),
      ...(genre ? { with_genres: String(genre) } : {}),
      sort_by: 'vote_count.desc',
      'vote_count.gte': media === 'tv' ? '100' : '200',
    }).then((d) => d.results.map((r) => norm(r, media))).catch(() => []))),
    m.belongs_to_collection ? tmdb(`collection/${m.belongs_to_collection.id}`).then((c) => c.parts || []).catch(() => []) : [],
  ]);
  if (token !== titleToken) return;
  const sagaIds = new Set(saga.map((x) => x.id));
  const entry = (x) => state.library[keyOf(x)];
  const items = similarMix(recos, lists, {
    isOut: (x) => (x.id === m.id && x.media === media) || (media === 'movie' && sagaIds.has(x.id)) || entry(x)?.rating === 'down',
    isSeen: (x) => Boolean(entry(x)?.seen),
    genres: (m.genres || []).map((g) => g.id),
  });
  await Promise.all(items.map(async (r) => { r._avail = availability(await providersFor(r)); }));
  if (token !== titleToken) return;
  items.sort((x, y) => (y._avail.mine.length > 0) - (x._avail.mine.length > 0));
  renderGrid(grid, items, { empty: 'Pas de titre proche.' });
}

// ─── Réglages (mes abonnements) ──────────────────────────────────────────────

let allProviders = [];

async function loadAllProviders() {
  if (!allProviders.length) {
    const d = await tmdb('watch/providers/movie', { watch_region: state.region });
    const sorted = d.results.sort((a, b) => a.display_priorities?.[state.region] - b.display_priorities?.[state.region]);
    allProviders = [{ ...REPLAY_PROVIDER, provider_name: 'france.tv (replay)' }, ...sorted];
  }
  return allProviders;
}

// Premier lancement : on pré-coche Netflix, Prime Video, Canal+ et france.tv (gratuit).
async function autodetectProviders() {
  const list = await loadAllProviders();
  const picked = list.filter((p) => /netflix|prime video|^canal\+|^france\.tv/i.test(p.provider_name) && !/channel|kids/i.test(p.provider_name));
  state.settings.providers = picked.map((p) => ({ id: p.provider_id, name: p.provider_name, logo: p.logo_path || p.logo_url }));
  saveSettings();
  toast(`Abonnements détectés : ${picked.map((p) => p.provider_name).join(', ')}. Modifiable dans Réglages.`);
}

// Raccourcis pour cocher d'un coup (décochable ensuite). Les offres Canal+ varient : vérifie la tienne.
const PACKS = [
  // via : ces apps s'ouvrent dans Canal+ (pas d'abonnement séparé). Netflix reste direct (compte Netflix activé par Canal+).
  { label: 'Apps incluses dans Canal+', match: /^(canal\+|netflix|hbo max|paramount plus|apple tv)/i, via: /^(hbo max|paramount plus|apple tv)/i },
  { label: 'Gratuits et replay', title: 'france.tv, Arte, TF1+, M6+, Pluto TV, Plex', match: /^(france\.tv.*|arte|tf1\+|m6\+|pluto tv|plex)$/i },
  { label: 'Animé', title: 'ADN, Crunchyroll', match: /^(adn|crunchyroll)$/i },
];
const notAddon = (p) => !/channel|store|kids/i.test(p.provider_name);

async function openSettings(focus) {
  const dlg = $('#settings');
  const body = $('#settings-body');
  body.innerHTML = '<div class="sk sk-title"></div><div class="sk sk-line"></div><div class="sk sk-line short"></div>';
  dlg.showModal();
  let all;
  try {
    all = await loadAllProviders();
  } catch (err) {
    body.innerHTML = `<p class="empty error">${esc(err.message)}</p>`;
    return;
  }
  const selected = new Set(myProviderIds());
  const via = new Map((state.settings.providers || []).map((p) => [p.id, p.via]));
  // « via Canal+ » proposé pour les vrais abonnements hors Canal+ lui-même.
  const canVia = (p) => p.provider_id > 0 && !isFree(p) && !/^canal\+/i.test(p.provider_name);
  // Mes services d'abord, puis le reste par popularité.
  const list = [...all.filter((p) => selected.has(p.provider_id)), ...all.filter((p) => !selected.has(p.provider_id))];
  // Une ligne par service : « Netflix » et « Netflix Standard with Ads » ne font qu'un.
  const families = [...list.reduce((map, p) => {
    const k = cleanName(p.provider_name).toLowerCase();
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(p);
    return map;
  }, new Map()).values()].map((members) => {
    const base = members.find((p) => p.provider_name === cleanName(p.provider_name)) || members[0];
    return { base, members, name: cleanName(base.provider_name), ids: members.map((p) => p.provider_id), on: members.some((p) => selected.has(p.provider_id)) };
  });
  body.innerHTML = `
    <header class="sheet-head">
      <h2>Abonnements</h2>
      <p>Active les services auxquels tu as accès. Une ligne par service : les variantes « avec pub » suivent.</p>
    </header>
    <div class="packs">${PACKS.map((p, i) => `<button type="button" class="pill" data-pack="${i}"${p.title ? ` title="${esc(p.title)}"` : ''}>${icon('plus')}<span>${esc(p.label)}</span></button>`).join('')}</div>
    <label class="field">${icon('search')}<input class="prov-search" type="search" placeholder="Rechercher un service" aria-label="Rechercher un service"></label>
    <div class="prov-list">${families
      .map((f) => `<label class="prov" data-name="${esc(f.name.toLowerCase())}">
        <input type="checkbox" class="switch" value="${f.ids.join(',')}" ${f.on ? 'checked' : ''}>
        <img src="${logoSrc(f.base)}" alt="">
        <span class="prov-name">${esc(f.name)}</span>
        ${canVia(f.base) ? `<select class="via" title="Où l'ouvrir" aria-label="Ouvrir ${esc(f.name)}"><option value="">Direct</option>
          <option value="canal" ${via.get((f.members.find((p) => selected.has(p.provider_id) && p === f.base) || f.members.find((p) => selected.has(p.provider_id)) || f.base).provider_id) === 'canal' ? 'selected' : ''}>Via Canal+</option></select>` : ''}</label>`)
      .join('')}</div>
    <p class="note">Canal+ en clair (programmes gratuits de la chaîne) n'a pas de catalogue public : il n'apparaît pas dans les disponibilités.</p>
    <section class="card-box">
      <h3>Carte de cinéma</h3>
      <p class="note">Les salles qui l'acceptent passent en premier dans les séances. Reconnaissance par le nom de la salle.</p>
      <select class="select card-select" aria-label="Carte de cinéma"><option value="">Aucune</option>${CARDS.map((c) => `<option value="${c.id}" ${state.settings.card === c.id ? 'selected' : ''}>${esc(c.label)} (${esc(c.note)})</option>`).join('')}</select>
    </section>
    <section class="import-box">
      <h3>Importer mon historique</h3>
      <p class="note">Letterboxd (export .zip ou .csv), IMDb (notes ou liste .csv), Trakt (.json), Netflix (historique de visionnage .csv). Les titres rejoignent « Déjà vus », « À voir » et « En cours ».</p>
      <label class="btn file">${icon('upload')}<span>Choisir un fichier</span><input type="file" accept=".csv,.json,.zip,text/csv,application/json,application/zip" class="sr-only"></label>
      <p class="import-status" aria-live="polite"></p>
    </section>
    <section class="card-box data-box">
      <h3>Mes données</h3>
      <p class="note backup-note">Copie automatique chaque jour dans le dossier data/backups (14 jours gardés).</p>
      <a class="btn" href="/api/export" download>${icon('download')}<span>Exporter mes données</span></a>
    </section>
    <section class="card-box health-box">
      <h3>État des sources</h3>
      <ul class="health-list"><li class="note">Vérification…</li></ul>
    </section>
    <div class="sheet-foot"><button type="button" class="btn primary block save">Enregistrer</button></div>`;
  bindImport(body.querySelector('.import-box'));
  getJson('/api/backup').then((b) => {
    if (b.last) body.querySelector('.backup-note').textContent = `Copie automatique chaque jour dans le dossier data/backups (14 jours gardés). Dernière : ${dayLabel(b.last).toLowerCase()}.`;
  }).catch(() => {});
  loadHealth(body.querySelector('.health-list'));
  if (focus === 'import') body.querySelector('.import-box').scrollIntoView({ block: 'start' });
  body.querySelector('.prov-search').oninput = (e) => {
    const q = e.target.value.trim().toLowerCase();
    body.querySelectorAll('.prov').forEach((el) => { el.hidden = !el.dataset.name.includes(q); });
  };
  body.querySelectorAll('[data-pack]').forEach((btn) => {
    btn.onclick = () => {
      const { match, via: viaMatch } = PACKS[btn.dataset.pack];
      const hits = list.filter((p) => match.test(p.provider_name) && notAddon(p));
      const ids = new Set(hits.map((p) => p.provider_id));
      const viaIds = new Set(hits.filter((p) => viaMatch?.test(p.provider_name)).map((p) => p.provider_id));
      body.querySelectorAll('.prov').forEach((row) => {
        const rowIds = row.querySelector('input').value.split(',').map(Number);
        if (rowIds.some((id) => ids.has(id))) row.querySelector('input').checked = true;
        if (rowIds.some((id) => viaIds.has(id)) && row.querySelector('.via')) row.querySelector('.via').value = 'canal';
      });
      btn.classList.add('on');
      btn.querySelector('use').setAttribute('href', '#i-check');
    };
  });
  body.querySelector('.save').onclick = () => {
    const picked = new Map([...body.querySelectorAll('.prov')]
      .filter((row) => row.querySelector('input').checked)
      .flatMap((row) => row.querySelector('input').value.split(',').map((id) => [Number(id), row.querySelector('.via')?.value || undefined])));
    state.settings.providers = list
      .filter((p) => picked.has(p.provider_id))
      .map((p) => ({ id: p.provider_id, name: p.provider_name, logo: p.logo_path || p.logo_url, via: picked.get(p.provider_id) }));
    const card = body.querySelector('.card-select').value;
    if (card) state.settings.card = card;
    else delete state.settings.card;
    saveSettings();
    foryouCache = null;
    dlg.close();
    refreshView();
  };
}

// ─── Accueil ─────────────────────────────────────────────────────────────────
// Un titre du jour, « Reprendre », puis des rangées qui défilent à l'horizontale. Une rangée se charge à l'approche
// de l'écran, disparaît si elle est vide, et ne répète pas un titre déjà montré au-dessus.

const RAIL_MAX = 20;
let homeState = null; // { key, at, used } de l'affichage en cours

const railObserver = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    railObserver.unobserve(e.target);
    e.target.loadRail?.();
  }
}, { rootMargin: '600px 0px' });

const notSeen = (m) => { const k = keyOf(m); const e = state.library[k]; return !e?.seen && weightOf(e) >= 0 && !state.signals[k]?.pass && !seenByOthers(m); };
const noJunk = (m) => !(m.genre_ids || []).some((g) => TV_JUNK.includes(g));
// Disponibles sur mes services, dans l'ordre reçu ; s'arrête dès qu'il y en a assez.
async function onMine(list, max = RAIL_MAX) {
  const out = [];
  for (let i = 0; i < list.length && out.length < max; i += 12) {
    const part = list.slice(i, i + 12);
    await Promise.all(part.map(async (m) => { m._avail = availability(await providersFor(m)); }));
    out.push(...part.filter((m) => m._avail.mine.length));
  }
  return out.slice(0, max);
}

// Rangée : { title, sub?, more?: { label, run }, ranked?, tabs?: [[valeur, libellé]], load: async (onglet) => titres | { title, items } }.
function addRail(host, def, used = null) {
  const sec = document.createElement('section');
  sec.className = `rail${def.ranked ? ' ranked' : ''}`;
  let tab = def.tabs?.[0][0];
  const head = (title) => `<div class="rail-head"><h2>${esc(title)}</h2>${def.sub ? `<small>${esc(def.sub)}</small>` : ''}
      ${def.tabs ? segHtml('rail', def.tabs, tab, title) : ''}<span class="spacer"></span>
      ${def.more ? `<button type="button" class="link rail-more">${esc(def.more.label || 'Tout voir')}</button>` : ''}
      <div class="rail-nav"><button type="button" class="icon-btn small" data-dir="-1" aria-label="Précédents" disabled>${icon('chevron-left')}</button><button type="button" class="icon-btn small" data-dir="1" aria-label="Suivants">${icon('chevron-right')}</button></div></div>`;
  sec.setAttribute('aria-label', def.title);
  sec.innerHTML = `${head(def.title)}<div class="rail-track">${skeletons(8)}</div>`;
  const track = sec.querySelector('.rail-track');
  const nav = () => {
    const [prev, next] = sec.querySelectorAll('.rail-nav button');
    prev.disabled = track.scrollLeft < 8;
    next.disabled = track.scrollLeft + track.clientWidth > track.scrollWidth - 8;
    sec.querySelector('.rail-nav').hidden = prev.disabled && next.disabled;
  };
  track.addEventListener('scroll', debounce(nav, 80), { passive: true });
  let turn = 0;
  sec.loadRail = async () => {
    const mine = ++turn;
    let res;
    try { res = await def.load(tab); } catch { res = null; }
    if (mine !== turn || !sec.isConnected) return;
    let items = (Array.isArray(res) ? res : res?.items || []).filter((m) => def.ranked || !used?.has(keyOf(m)));
    items = [...new Map(items.map((m) => [keyOf(m), m])).values()].slice(0, RAIL_MAX);
    if (items.length < (def.min || 1)) {
      if (!def.tabs) { sec.remove(); return; }
      track.innerHTML = '<p class="empty">Rien à montrer ici pour le moment.</p>';
      nav();
      return;
    }
    if (res.title) { sec.querySelector('h2').textContent = res.title; sec.setAttribute('aria-label', res.title); }
    if (!def.ranked) items.forEach((m) => used?.add(keyOf(m)));
    track.scrollLeft = 0;
    renderGrid(track, items);
    if (def.ranked) track.querySelectorAll('.card').forEach((el, i) => { el.dataset.rank = i + 1; });
    nav();
  };
  sec.querySelector('.rail-nav').onclick = (e) => {
    const b = e.target.closest('[data-dir]');
    if (b) track.scrollBy({ left: Number(b.dataset.dir) * track.clientWidth * 0.85, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  };
  if (def.more) sec.querySelector('.rail-more').onclick = def.more.run;
  if (def.tabs) {
    sec.querySelector('.seg').onclick = (e) => {
      const b = e.target.closest('[data-v]');
      if (!b || b.dataset.v === tab) return;
      tab = b.dataset.v;
      sec.querySelectorAll('.seg button').forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', x === b); });
      track.innerHTML = skeletons(8);
      sec.loadRail();
    };
  }
  host.append(sec);
  railObserver.observe(sec);
  return sec;
}

const openView = (view, hash = `#${HASH[view] || view}`) => { go({ view }, hash); showView(view); window.scrollTo(0, 0); refreshView(); };
const openNew = (tab) => { newTab = tab; openView('new'); };
const chartItems = (media, ids = []) => getJson(`/api/charts?${new URLSearchParams({ media, ...(ids.length ? { providers: ids.join(',') } : {}) })}`).then((d) => (d.items || []).map((m) => norm(m)));
const arrivalItems = () => getJson('/api/new?days=7').then((d) => (d.items || []).map((m) => norm(m)).filter(noJunk)
  .map((m) => ({ ...m, _arrivals: m.providers, _role: [[...new Set(m.providers.map((p) => cleanName(p.name)))].join(', '), m.season ? `Saison ${m.season}` : ''].filter(Boolean).join(' · ') })));
const leavingItems = () => getJson('/api/leaving?days=21').then((d) => (d.items || []).map((m) => norm(m)).filter(noJunk)
  .map((m) => ({ ...m, _role: `Jusqu'${daysLeft(m.until) === 0 ? "à aujourd'hui" : `au ${dayMonth(m.until)}`}` })));
// Mieux notés et connus d'abord, puis selon mes goûts.
const byInterest = (list) => {
  const taste = quickScorer(watchers(), feats);
  const s = new Map(list.map((m) => [m, taste(m) * 2 + ((m.vote_count || 0) >= 80 ? (m.vote_average || 0) / 10 : 0.4) + Math.min(1, Math.log10(1 + (m.popularity || 0)) / 3)]));
  return [...list].sort((a, b) => s.get(b) - s.get(a));
};

// Sagas entamées : la collection de chaque film vu est cherchée une fois et gardée dans le navigateur.
async function sagaItems() {
  const known = store.get('films.sagas') || {};
  const seen = Object.values(state.library).filter((e) => e.seen && (e.media || 'movie') === 'movie' && weightOf(e) >= 0)
    .sort((a, b) => (b.seenAt || b.updatedAt || 0) - (a.seenAt || a.updatedAt || 0)).slice(0, 150);
  await mapLimit(seen.filter((e) => !(e.id in known)), 8, async (e) => {
    const d = await tmdb(`movie/${e.id}`).catch(() => null);
    if (d) known[e.id] = d.belongs_to_collection?.id || 0;
  });
  store.set('films.sagas', known);
  const ids = [...new Set(seen.map((e) => known[e.id]).filter(Boolean))];
  const out = [];
  await mapLimit(ids, 6, async (id) => {
    const c = await tmdb(`collection/${id}`).catch(() => null);
    const r = c && nextInSaga(c.parts || [], (p) => state.library[`movie:${p.id}`]?.seen, isoDay(0));
    if (r?.next) out.push({ ...norm(r.next, 'movie'), _role: `Saga : ${r.seen} sur ${r.total} vus`, _order: ids.indexOf(id) });
  });
  out.forEach((m) => { m._skip = !notSeen(m); });
  const list = out.filter((m) => !m._skip);
  await Promise.all(list.map(async (m) => { m._avail = availability(await providersFor(m)); }));
  return list.sort((a, b) => (b._avail.mine.length > 0) - (a._avail.mine.length > 0) || a._order - b._order);
}

// Logo d'un service coché (france.tv n'a pas de logo TMDB).
const serviceLogo = (s) => (s.ids[0] < 0 ? REPLAY_PROVIDER.logo_url : logoSrc({ logo_path: s.provider.logo }));

// Premiers pas : sans aucun goût connu, « Pour toi » reste muet. Deux façons de démarrer, retirées dès qu'elles ont servi.
function renderWelcome(host) {
  if (hasSignal(state.library, state.signals)) return;
  const el = document.createElement('div');
  el.className = 'svc-ask welcome';
  el.innerHTML = `<p><b>Dis ce que tu aimes, l'accueil s'adapte.</b> Note quelques titres connus, ou importe ton historique Letterboxd, IMDb, Trakt ou Netflix.</p>
    <button type="button" class="btn small primary">Noter des titres</button><button type="button" class="btn small">Importer</button>`;
  const [rate, imp] = el.querySelectorAll('button');
  rate.onclick = openRate;
  imp.onclick = () => openSettings('import');
  host.append(el);
}

function homeRails() {
  const seeds = seedsOf(state.library, { signals: state.signals }).pos.filter((s) => !s.implicit);
  const because = (shift) => ({
    title: 'Parce que tu as aimé…', min: 5,
    load: async () => {
      const seed = ofTheDay(seeds.slice(0, 16), Date.now(), shift);
      if (!seed) return [];
      return { title: `Parce que tu as aimé ${seed.title}`, items: await onMine((await recsOf(seed)).filter((m) => notSeen(m) && noJunk(m))) };
    },
  });
  const hasSubs = myProviderIds().some((id) => id > 0);
  return [
    Object.values(state.library).some(LIST_FILTERS.watchlist) && { title: 'Dans ta liste, disponible maintenant', more: { run: () => { document.querySelector('#list-tabs [data-list="watchlist"]').click(); openView('list'); } },
      load: async () => {
        await replayReady;
        return onMine(Object.values(state.library).filter((e) => e.watchlist && !e.seen).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, 120).map((e) => norm(e, e.media || 'movie')));
      } },
    hasSignal(state.library, state.signals) && { title: 'Pour toi', more: { run: () => openView('foryou') }, load: async () => (await forYouMovies()).filter(notSeen).slice(0, 30) },
    { title: 'Top 10 en France', sub: 'aujourd’hui, toutes plateformes', ranked: true, tabs: [['movie', 'Films'], ['tv', 'Séries']], load: (media) => chartItems(media) },
    hasSubs && { title: 'Arrivé cette semaine', more: { run: () => openNew('subs') }, min: 3, load: async () => byInterest((await arrivalItems()).filter(notSeen)) },
    seeds.length > 0 && because(0),
    { title: 'Gratuit en ce moment', min: 4, more: { run: () => { openView('discover'); applyValues({ ...defaultValues(), where: 'replay' }, null); } },
      load: async () => {
        await replayReady;
        const list = [...state.replay.values()].filter((m) => notSeen(m) && noJunk(m) && (m.vote_count || 0) >= 60 && (m.vote_average || 0) >= 6.3
          && m.replays.some((o) => !o.until || daysLeft(o.until) >= 0));
        return byInterest(list).slice(0, 40);
      } },
    { title: 'Ce soir à la télé', min: 1, more: { run: () => openNew('tv') },
      load: async () => tonightOnTv(((await tvList()).items || []).map((m) => norm(m, 'movie')).filter(notSeen))
        .map((m) => ({ ...m, _role: `${m.air.start <= Date.now() ? 'En cours' : clock(m.air.start)} · ${m.air.channel.name}` })) },
    { title: 'Continue la saga', load: sagaItems },
    seeds.length > 4 && because(5),
    hasSubs && { title: 'Bientôt retiré', more: { run: () => openNew('leaving') }, min: 3, load: async () => byInterest((await leavingItems()).filter(notSeen)).slice(0, 14).sort((a, b) => a.until.localeCompare(b.until)) },
  ].filter(Boolean);
}

// Titre du jour : parmi les meilleures recommandations disponibles, sinon le classement du jour. Gardé pour la journée.
async function heroPick(key) {
  const memo = store.get('films.hero');
  if (memo?.day === isoDay(0) && memo.key === key && notSeen(memo.m)) return memo.m;
  let pool = [];
  if (hasSignal(state.library, state.signals)) pool = (await forYouMovies()).filter(notSeen).slice(0, 10);
  if (!pool.length) pool = await onMine((await chartItems('movie')).filter(notSeen), 10);
  const m = ofTheDay(pool);
  if (!m) return null;
  const { media, id, title, original_title, release_date, poster_path, genre_ids, _why } = m;
  const slim = { media, id, title, original_title, release_date, poster_path, genre_ids, _why };
  store.set('films.hero', { day: isoDay(0), key, m: slim });
  return slim;
}

async function renderHero(box, key) {
  if (!box.children.length) box.innerHTML = '<div class="home-hero sk"></div>';
  const pick = await heroPick(key).catch(() => null);
  if (homeState?.key !== key) return;
  const d = pick && await tmdb(`${pick.media}/${pick.id}`).catch(() => null);
  if (homeState?.key !== key) return;
  if (!d?.backdrop_path) { box.innerHTML = ''; return; }
  const m = { ...norm(d, pick.media), genre_ids: pick.genre_ids };
  const [p, links] = await Promise.all([providersFor(m), Promise.race([linksFor(m), new Promise((r) => { setTimeout(() => r([]), 2500); })])]);
  if (homeState?.key !== key) return;
  const a = availability(p);
  const best = a.mine[0] || a.free[0];
  const embed = best && embedUrl(best);
  const where = best && (viaOf(best) === 'canal' ? 'Canal+' : cleanName(best.provider_name));
  const meta = [year(m.release_date), m.runtime ? runtime(m.runtime) : m.number_of_seasons ? plural(m.number_of_seasons, 'saison') : '', esc((m.genres || []).slice(0, 2).map((g) => g.name).join(', ')),
    m.vote_count ? `${icon('star', 'star')}${note(m.vote_average)}` : ''].filter(Boolean).join('<span class="sep" aria-hidden="true">·</span>');
  box.innerHTML = `<article class="home-hero" aria-label="${esc(m.title)}">
      <img class="hh-img" src="${img(m.backdrop_path, 'w1280')}" srcset="${img(m.backdrop_path, 'w780')} 780w, ${img(m.backdrop_path, 'w1280')} 1280w" sizes="(max-width: 1368px) 100vw, 1320px" alt="" fetchpriority="high">
      <div class="hh-text"><p class="hh-why">${esc(pick._why || 'À voir aujourd’hui')}</p><h2>${esc(m.title)}</h2><p class="hh-meta">${meta}</p>
        ${m.overview ? `<p class="hh-over">${esc(m.overview)}</p>` : ''}
        <div class="cta-row">${best ? `<a class="btn primary" target="watch" href="${esc(watchUrl(best, m, a.link, links))}" data-wk="${esc(watchRef(m))}" data-prov="${esc(where)}"${embed ? ` data-play="${esc(embed)}" data-title="${esc(m.title)}"` : ''}>${icon('play')}${embed ? 'Lire' : `Regarder sur ${esc(where)}`}</a>` : ''}
          <button type="button" class="btn hh-open">Détails</button></div></div></article>`;
  bindPlay(box);
  box.querySelector('.hh-open').onclick = () => openTitle(m.media, m.id);
}

// Mes services en vignettes : un clic ouvre la page du service. Un service regardé mais pas coché est proposé une fois.
function renderServices(host) {
  const list = servicesOf(state.settings.providers || []);
  if (!list.length) return;
  const sec = document.createElement('section');
  sec.className = 'rail services';
  sec.setAttribute('aria-label', 'Tes services');
  sec.innerHTML = `<div class="svc-list">${list.map((s) => `<a class="svc" href="#service/${s.ids[0]}" title="${esc(s.name)}">
      <img src="${serviceLogo(s)}" alt=""><span>${esc(s.name)}</span></a>`).join('')}
      <button type="button" class="svc svc-add" title="Ajouter un service"><span class="svc-plus">${icon('plus')}</span><span>Ajouter</span></button></div>`;
  sec.querySelector('.svc-add').onclick = () => openSettings();
  host.append(sec);
}

async function suggestService(host) {
  const dismissed = state.settings.serviceAsked || {};
  const miss = missingServices(watchSessions, SERVICE_IDS, myProviderIds()).find((x) => !dismissed[x.service]);
  if (!miss || host.querySelector('.svc-ask:not(.welcome)')) return;
  const p = (await loadAllProviders().catch(() => [])).find((x) => x.provider_id === miss.id);
  if (!p || !host.isConnected || host.querySelector('.svc-ask:not(.welcome)') || currentView !== 'home') return;
  const name = SERVICE_NAMES[miss.service];
  const el = document.createElement('div');
  el.className = 'svc-ask';
  el.innerHTML = `<img src="${logoSrc(p)}" alt=""><p><b>Tu regardes ${esc(name)}, mais il n'est pas dans tes services.</b> Son catalogue manque donc dans tes résultats.</p>
    <button type="button" class="btn small primary">Ajouter</button><button type="button" class="icon-btn small" aria-label="Ne plus proposer ${esc(name)}">${icon('close')}</button>`;
  const [add, no] = el.querySelectorAll('button');
  const close = () => { state.settings.serviceAsked = { ...(state.settings.serviceAsked || {}), [miss.service]: Date.now() }; saveSettings(); el.remove(); };
  add.onclick = () => {
    state.settings.providers = [...(state.settings.providers || []), { id: p.provider_id, name: p.provider_name, logo: p.logo_path }];
    foryouCache = null;
    close();
    toast(`${name} ajouté à tes services.`);
    renderHome();
  };
  no.onclick = close;
  host.prepend(el);
}

function renderHome() {
  renderResume();
  const key = `${myProviderIds().join(',')}|${watcherIds().join(',')}|${isoDay(0)}|${hasSignal(state.library, state.signals)}`;
  const body = $('#home-body');
  suggestService(body);
  // Retour sur l'accueil : les rangées restent en place (les cartes se mettent à jour seules), une heure au plus.
  if (homeState?.key === key && Date.now() - homeState.at < 3600e3) return;
  homeState = { key, at: Date.now(), used: new Set() };
  body.innerHTML = '';
  renderHero($('#home-hero'), key);
  renderWelcome(body);
  renderServices(body);
  for (const def of homeRails()) addRail(body, def, homeState.used);
}

// ─── Page d'un service : ce qui monte, arrivées, départs, puis tout le catalogue ────────────────────────────────

const svcSort = { media: 'movie', sort: 'popularity.desc' };
let svcToken = 0;
function renderService(id) {
  const token = ++svcToken;
  const box = $('#service-body');
  const svc = servicesOf(state.settings.providers || []).find((s) => s.ids.includes(Number(id)));
  if (!svc) { openView('home'); return; }
  const mine = new Set(svc.ids);
  const here = (m) => (m.providers || []).some((p) => mine.has(p.id));
  const replayOnly = svc.ids.every((x) => x < 0);
  box.innerHTML = `<header class="page-head"><div class="svc-title"><img src="${serviceLogo(svc)}" alt=""><div><h1>${esc(svc.name)}</h1><p class="subtitle" id="svc-count"></p></div></div></header>
    <div class="svc-rails"></div>
    <section class="svc-all"><div class="rail-head"><h2>Tout le catalogue</h2></div><div class="toolbar"></div><div class="grid"></div><button type="button" class="more" hidden>Plus de titres</button></section>`;
  const rails = box.querySelector('.svc-rails');
  if (!replayOnly) {
    addRail(rails, { title: `Populaire sur ${svc.name}`, ranked: true, tabs: [['movie', 'Films'], ['tv', 'Séries']], load: (media) => chartItems(media, svc.ids.filter((x) => x > 0)) });
    addRail(rails, { title: 'Arrivé cette semaine', load: async () => byInterest((await arrivalItems()).filter(here)) });
    addRail(rails, { title: 'Bientôt retiré', load: async () => (await leavingItems()).filter(here).sort((a, b) => a.until.localeCompare(b.until)) });
  }
  const bar = box.querySelector('.svc-all .toolbar');
  const grid = box.querySelector('.svc-all .grid');
  const more = box.querySelector('.svc-all .more');
  let page = 0;
  let turn = 0;
  const load = async () => {
    const mineTurn = turn;
    const next = page + 1;
    more.hidden = true;
    grid.insertAdjacentHTML('beforeend', skeletons(6));
    let items = [];
    let last = true;
    let total = 0;
    try {
      const replays = async () => { await replayReady; return [...state.replay.values()].filter((m) => m.media === svcSort.media && m.replays.some((o) => mine.has(o.provider_id))); };
      if (replayOnly) {
        items = (await replays()).sort(compareBy(svcSort.sort));
        total = items.length;
      } else {
        const d = await tmdb(`discover/${svcSort.media}`, {
          with_watch_providers: svc.ids.filter((x) => x > 0).join('|'), watch_region: state.region, with_watch_monetization_types: 'flatrate|free|ads',
          sort_by: svcSort.media === 'tv' ? svcSort.sort.replace('primary_release_date', 'first_air_date') : svcSort.sort, include_adult: false, page: next,
          ...(svcSort.sort.startsWith('vote_average') ? { 'vote_count.gte': 300 } : {}),
          ...(svcSort.sort.startsWith('primary') ? { [svcSort.media === 'tv' ? 'first_air_date.lte' : 'primary_release_date.lte']: isoDay(0) } : {}),
          ...(svcSort.media === 'tv' ? { without_genres: TV_JUNK.join(',') } : {}),
        });
        items = d.results.map((m) => norm(m, svcSort.media));
        last = d.page >= Math.min(500, d.total_pages);
        total = d.total_results;
      }
    } catch (err) { toast(`Catalogue indisponible : ${err.message}`); last = page === 0; }
    if (token !== svcToken || mineTurn !== turn) return;
    page = next;
    grid.querySelectorAll('.sk-card').forEach((el) => el.remove());
    renderGrid(grid, items, { append: true, empty: 'Aucun titre trouvé pour ce service.' });
    if (total) $('#svc-count').textContent = `${plural(total, svcSort.media === 'tv' ? 'série' : 'film')}`;
    more.hidden = last;
  };
  const start = () => {
    turn += 1;
    page = 0;
    grid.innerHTML = '';
    bar.innerHTML = `${segHtml('media', [['movie', 'Films'], ['tv', 'Séries']], svcSort.media, 'Type')}
      ${segHtml('sort', [['popularity.desc', 'Populaires'], ['vote_average.desc', 'Mieux notés'], ['primary_release_date.desc', 'Récents']], svcSort.sort, 'Tri')}`;
    load();
  };
  bar.onclick = (e) => {
    const b = e.target.closest('[data-v]');
    if (!b) return;
    svcSort[b.closest('[data-k]').dataset.k] = b.dataset.v;
    start();
  };
  more.onclick = load;
  start();
}

// ─── Calendrier : prochains épisodes de mes séries, sorties de mes films « À voir » ─────────────────────────────

async function renderCalendar(body, token) {
  $('#new-count').textContent = '';
  const all = Object.values(state.library);
  const tracked = all.filter((e) => e.media === 'tv' && weightOf(e) >= 0 && (e.follow || e.watchlist || e.seen || hasProgress(e)));
  const wanted = all.filter((e) => (e.media || 'movie') === 'movie' && e.watchlist && !e.seen && (!e.release_date || e.release_date >= `${new Date().getFullYear() - 1}`));
  const shows = [];
  const films = [];
  await Promise.all([
    mapLimit(tracked, 8, async (entry) => {
      const d = await tmdb(`tv/${entry.id}`).catch(() => null);
      if (d?.next_episode_to_air) shows.push({ entry: { ...entry, title: entry.title || d.name }, next: d.next_episode_to_air });
    }),
    // Date de sortie en France quand elle est connue (celle de TMDB est souvent la date américaine).
    mapLimit(wanted, 8, async (entry) => {
      const d = await tmdb(`movie/${entry.id}`, { append_to_response: 'release_dates' }).catch(() => null);
      if (d) films.push({ ...entry, release_date: frenchTheatrical(d.release_dates, state.region) || d.release_date });
    }),
  ]);
  if (token !== newToken) return;
  const groups = calendarOf({ shows, films, today: isoDay(0) });
  const items = groups.flatMap((g) => g.items);
  // Peu de dates : des séries populaires dont un épisode arrive, à suivre d'un clic sur leur fiche.
  const suggest = () => addRail(body, { title: 'À suivre sur tes services', load: async () => {
    const [a, b] = await Promise.all([chartItems('tv'), tmdb('tv/on_the_air').then((d) => d.results.map((m) => norm(m, 'tv')), () => [])]);
    const list = [...new Map([...a, ...b].map((m) => [keyOf(m), m])).values()].filter((m) => notSeen(m) && noJunk(m) && !shows.some((s) => s.entry.id === m.id)).slice(0, 30);
    await mapLimit(list, 8, async (m) => { m._next = (await tmdb(`tv/${m.id}`).catch(() => null))?.next_episode_to_air; });
    return (await onMine(list.filter((m) => m._next?.air_date >= isoDay(0)))).map((m) => ({ ...m, _role: `${epCode(m._next.season_number, m._next.episode_number)} le ${dayMonth(m._next.air_date)}` }));
  } });
  if (!items.length) {
    body.innerHTML = `<p class="empty">Rien d'annoncé. Le calendrier montre les prochains épisodes des séries que tu suis ou as commencées, et les sorties des films que tu as mis dans « À voir ».</p>`;
    body.onclick = null;
    suggest();
    return;
  }
  $('#new-count').textContent = plural(items.length, 'date') + ' à venir';
  const what = (x) => (x.kind === 'episode' ? [epCode(x.season, x.episode), /^(?:É|E)pisode \d+$/.test(x.name) ? '' : x.name].filter(Boolean).join(' · ') : 'Sortie au cinéma');
  body.innerHTML = `<div class="history-view cal">${groups.map((g) => {
    const left = daysLeft(g.date);
    const label = left === 0 ? "Aujourd'hui" : left === 1 ? 'Demain' : new Date(`${g.date}T12:00`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
    return `<section class="hv-day"><h3>${label[0].toUpperCase()}${label.slice(1)}${left > 1 ? `<small>dans ${left} jours</small>` : ''}</h3><ol class="hv-list">${g.items.map((x) => {
      const e = x.entry;
      const media = e.media || 'movie';
      return `<li class="hv-item cal-item">${e.poster_path ? `<img loading="lazy" src="${img(e.poster_path, 'w92')}" alt="">` : '<span class="jv-ph"></span>'}
        <a class="hv-main" href="#${media === 'tv' ? 'serie' : 'film'}/${e.id}" data-open-media="${media}" data-open-id="${e.id}"><b>${esc(e.title)}</b><small>${esc(what(x))}</small></a></li>`;
    }).join('')}</ol></section>`;
  }).join('')}
    <button type="button" class="btn cal-ics">${icon('calendar')}Ajouter à mon agenda</button></div>`;
  body.querySelector('.cal-ics').onclick = () => {
    const ics = toIcsMany(items.map((x) => ({ title: `${x.entry.title}, ${what(x)}`, start: new Date(`${x.date}T21:00`), minutes: x.runtime || 60, uid: `cal-${keyOf(x.entry)}-${x.date}@films.local` })));
    downloadIcs(ics, 'Films - calendrier');
  };
  if (items.length < 6) suggest();
  body.onclick = (ev) => {
    const a = ev.target.closest('[data-open-id]');
    if (!a || ev.metaKey || ev.ctrlKey) return;
    ev.preventDefault();
    openTitle(a.dataset.openMedia, Number(a.dataset.openId));
  };
}

// ─── Nouveautés ──────────────────────────────────────────────────────────────

let newTab = 'subs';
let newToken = 0;
const newFilter = { media: 'all', provider: 0, cinema: 'now', tv: 'all', tvch: 'free' };
const dayMonth = (iso) => new Date(`${iso.slice(0, 10)}T12:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });
const dayLabel = (iso) => (iso === isoDay(0) ? "Aujourd'hui" : iso === isoDay(-1) ? 'Hier' : dayMonth(iso));
const daysLeft = (iso) => Math.round((new Date(`${iso.slice(0, 10)}T12:00`) - new Date(`${isoDay(0)}T12:00`)) / 864e5);

// Grille par groupes : [{ title, items }] → sections titrées.
function renderGroups(body, groups, empty) {
  const shown = groups.filter((g) => g.items.length);
  if (!shown.length) { body.innerHTML = `<p class="empty">${empty}</p>`; return; }
  body.innerHTML = shown.map((g, i) => `<section class="group-block">
      <h2 class="group-title">${esc(g.title)}<small>${g.items.length}</small></h2><div class="grid" data-g="${i}"></div></section>`).join('');
  shown.forEach((g, i) => renderGrid(body.querySelector(`[data-g="${i}"]`), g.items));
}

// Sélection triée : une seule grille, sans découpage par jour.
function renderFlat(body, items) {
  body.innerHTML = '<div class="grid"></div>';
  renderGrid(body.firstChild, items);
}

// Barre d'outils : boutons à état (data-v) groupés.
function segHtml(key, options, value, label) {
  return `<div class="seg small" role="group" aria-label="${esc(label)}" data-k="${key}">${options
    .map(([v, l]) => `<button type="button" data-v="${esc(String(v))}" class="${String(v) === String(value) ? 'on' : ''}" aria-pressed="${String(v) === String(value)}">${esc(l)}</button>`).join('')}</div>`;
}

// Tri d'une sélection : menu « Trier », choix retenu par vue sur cet appareil. '' = ordre naturel de la vue.
const sortOf = (view) => (store.get('films.sorts') || {})[view] || '';
function sortHtml(view, natural, keys) {
  const cur = keys.includes(sortOf(view)) ? sortOf(view) : '';
  return `<select class="select sort-select" data-sort-view="${view}" aria-label="Trier par">${[['', natural], ...keys.map((k) => [k, SORT_LABELS[k]])]
    .map(([k, l]) => `<option value="${k}"${k === cur ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
}
// `draw` peut recréer le menu : le clavier garde sa place.
function bindSort(root, draw) {
  const sel = root.querySelector('[data-sort-view]');
  if (!sel) return;
  sel.onchange = () => {
    const view = sel.dataset.sortView;
    store.set('films.sorts', { ...store.get('films.sorts'), [view]: sel.value });
    draw();
    root.querySelector(`[data-sort-view="${view}"]`)?.focus({ preventScroll: true });
  };
}

// ─── Zapping : bandes-annonces en plein écran, une après l'autre ──────────────
// Sources : Pour toi, arrivées de la semaine sur mes abos, cinéma (à l'affiche + bientôt), ma liste « À voir ».
// Bande-annonce regardée longtemps ou zappée en quelques secondes : signal pour Pour toi.
// La bande-annonce de chaque titre est cherchée au moment d'y arriver (et les deux suivantes à l'avance).
const ZAP_SOURCES = [['foryou', 'Pour toi'], ['subs', 'Sur mes abos'], ['cinema', 'Au cinéma'], ['list', 'Ma liste']];
let zapSource = 'subs';

async function zapItems(source) {
  const skip = (m) => { const k = keyOf(m); const e = state.library[k]; return e?.seen || weightOf(e) < 0 || state.signals[k]?.pass; };
  let list = [];
  if (source === 'foryou') {
    list = (await forYouMovies()).map((m) => ({ ...m, _zap: m._why || 'Pour toi' }));
  } else if (source === 'subs') {
    const { items = [] } = await getJson('/api/new?days=7');
    list = items.filter((m) => !(m.genre_ids || []).some((g) => TV_JUNK.includes(g))).map((m) => norm(m))
      .sort((a, b) => (b.popularity || 0) - (a.popularity || 0))
      .map((m) => ({ ...m, _zap: `${m.season ? `Saison ${m.season} · ` : ''}Sur ${[...new Set(m.providers.map((p) => cleanName(p.name)))].join(', ')} depuis le ${dayMonth(m.date)}` }));
  } else if (source === 'cinema') {
    const today = isoDay(0);
    const pages = await Promise.all(['movie/now_playing', 'movie/upcoming'].flatMap((path) => [1, 2].map((page) => tmdb(path, { region: state.region, page }).catch(() => ({ results: [] })))));
    list = [...new Map(pages.flatMap((d) => d.results || []).map((m) => [m.id, norm(m, 'movie')])).values()]
      .sort((a, b) => (b.popularity || 0) - (a.popularity || 0))
      .map((m) => ({ ...m, _zap: m.release_date > today ? `Au cinéma le ${dayMonth(m.release_date)}` : 'En salle' }));
  } else {
    list = Object.values(state.library).filter((e) => e.watchlist && !e.seen)
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).map((e) => ({ ...norm(e), _zap: 'Dans ta liste À voir' }));
  }
  return list.filter((m) => !skip(m)).slice(0, 40);
}

async function zapTrailer(m) {
  if (m._trailer !== undefined) return m._trailer;
  m._trailer = (async () => {
    // Fiche complète en un appel : vidéos + résumé/image/genres qui manquent aux titres de « Ma liste ».
    const full = await tmdb(`${m.media}/${m.id}`, { append_to_response: 'videos', include_video_language: 'fr,en,null' }).catch(() => ({}));
    const d = full.videos || {};
    m.overview ||= full.overview;
    m.backdrop_path ||= full.backdrop_path;
    if (!m.genre_ids?.length && full.genres) m.genre_ids = full.genres.map((g) => g.id);
    const rank = (v) => (v.iso_639_1 === 'fr' ? 0 : 2) + (v.type === 'Trailer' ? 0 : 1);
    const keys = (d.results || []).filter((v) => v.site === 'YouTube' && /Trailer|Teaser/.test(v.type)).sort((a, b) => rank(a) - rank(b)).map((v) => v.key).slice(0, 6);
    if (!keys.length) return null;
    return getJson(`/api/trailer?keys=${keys.join(',')}`).then((r) => r.key).catch(() => keys[0]);
  })();
  return m._trailer;
}

async function openZap(source = zapSource) {
  zapSource = source;
  const dlg = $('#zap');
  const body = $('#zap-body');
  if (!dlg.open) dlg.showModal();
  const token = (dlg._token = (dlg._token || 0) + 1);
  let items = [];
  let idx = 0;
  let dir = 1;
  let lock = 0;
  let cur = null; // { m, at } : bande-annonce en cours (temps regardé)
  let rateTimer = 0; // noté dans le zapping → suivante après un court instant
  const leave = ({ ended = false, forward = false } = {}) => {
    if (!cur) return;
    const t = Date.now() - cur.at;
    if (ended || t >= 25_000) signal(cur.m, 'watched');
    else if (forward && t < 4000) signal(cur.m, 'skips');
    cur = null;
  };

  body.innerHTML = `<div class="zap-top">${segHtml('zsrc', ZAP_SOURCES, source, 'Source')}<span class="zap-count"></span>
      <button type="button" class="dlg-close zap-close" aria-label="Fermer">${icon('close')}</button></div>
    <div class="zap-stage"><div class="zap-frame"><p class="zap-wait">Chargement…</p></div></div>
    <div class="zap-info" hidden></div>`;
  const stage = body.querySelector('.zap-frame');
  const info = body.querySelector('.zap-info');
  body.querySelector('.zap-close').onclick = () => dlg.close();
  body.querySelector('[data-k="zsrc"]').onclick = (e) => {
    const b = e.target.closest('[data-v]');
    if (b && b.dataset.v !== zapSource) openZap(b.dataset.v);
  };

  const empty = (msg) => {
    stage.innerHTML = `<p class="zap-wait">${esc(msg)}</p>`;
    info.hidden = true;
    body.querySelector('.zap-count').textContent = '';
  };
  try {
    items = await zapItems(source);
  } catch (err) {
    if (token === dlg._token) empty(err.message);
    return;
  }
  if (token !== dlg._token) return;
  if (!items.length) {
    empty(source === 'foryou' ? 'Note quelques titres : Pour toi trouvera des idées à zapper.' : source === 'list' ? 'Rien à voir dans ta liste pour le moment.' : source === 'subs' ? 'Rien de neuf sur tes abonnements cette semaine.' : 'Aucun film en salle trouvé.');
    return;
  }

  const drawInfo = (m) => {
    const e = state.library[keyOf(m)] || {};
    const focused = [...info.querySelectorAll('button')].findIndex((b) => b === document.activeElement);
    const meta = [year(m.release_date), kindLabel(m.media), ...(m.genre_ids || []).slice(0, 2).map((g) => state.genreNames[g]).filter(Boolean)].filter(Boolean).join(' · ');
    info.hidden = false;
    info.innerHTML = `<div class="zap-text">
        <p class="zap-label">${esc(m._zap || '')}</p>
        <h2>${esc(m.title)}</h2>
        <p class="zap-meta">${esc(meta)}</p>
        ${e.seen ? `<div class="rate-row zap-rate"><span class="rate-label">Ta note</span>${raterHtml(keyOf(m))}</div>`
          : m.overview ? `<p class="zap-ov">${esc(m.overview)}</p>` : ''}
      </div>
      <div class="zap-acts">
        <button type="button" class="btn zap-want" aria-pressed="${!!e.watchlist}">${icon('bookmark')}${e.watchlist ? 'Dans ta liste' : 'À voir'}</button>
        <button type="button" class="btn zap-seen" aria-pressed="${!!e.seen}" title="Déjà vu (D), noter de 1 à 5">${icon('check')}Déjà vu</button>
        <button type="button" class="btn zap-open">Fiche</button>
        <button type="button" class="btn zap-pass" title="Pas pour moi" aria-label="Pas pour moi">${icon('close')}<span>Pas pour moi</span></button>
        <span class="zap-nav">
          <button type="button" class="btn icon-only zap-prev" aria-label="Précédente" ${idx === 0 ? 'disabled' : ''}>${icon('chevron-left')}</button>
          <button type="button" class="btn icon-only zap-next" aria-label="Suivante">${icon('chevron-left')}</button>
        </span>
      </div>`;
    info.querySelector('.zap-want').onclick = () => {
      const on = !(state.library[keyOf(m)] || {}).watchlist;
      setLib(m, { watchlist: on });
      announce(on ? `${m.title} ajouté à À voir` : `${m.title} retiré de À voir`);
      drawInfo(m);
      info.querySelector('.zap-want').focus();
    };
    info.querySelector('.zap-seen').onclick = () => {
      const on = !(state.library[keyOf(m)] || {}).seen;
      clearTimeout(rateTimer);
      if (on) { cur = null; setLib(m, { seen: true }); seenTogether(m); } // un film vu : sa bande-annonce n'est plus un avis
      else setLib(m, { seen: false });
      announce(on ? `${m.title} : déjà vu. Note-le de 1 à 5.` : `${m.title} : retiré des vus`);
      drawInfo(m);
      (info.querySelector('.zap-rate .rater') || info.querySelector('.zap-seen')).focus();
    };
    const rater = info.querySelector('.zap-rate .rater');
    if (rater) bindRater(rater, m, (v) => afterRate(m, v));
    info.querySelector('.zap-open').onclick = () => { dlg.close(); openTitle(m.media, m.id); };
    info.querySelector('.zap-pass').onclick = () => {
      cur = null;
      signal(m, 'pass', 1);
      announce(`${m.title} : pas pour moi`);
      items.splice(idx, 1);
      if (!items.length) { empty('Plus rien à zapper.'); return; }
      idx = Math.min(idx, items.length - 1);
      dir = 1;
      show();
    };
    info.querySelector('.zap-prev').onclick = () => go(-1);
    info.querySelector('.zap-next').onclick = () => go(1);
    if (focused >= 0) info.querySelectorAll('button')[focused]?.focus();
  };

  // Noté : on laisse voir la note, puis bande-annonce suivante (une nouvelle note relance l'attente).
  const afterRate = (m, v) => {
    clearTimeout(rateTimer);
    if (!v) return;
    cur = null;
    rateTimer = setTimeout(() => { if (dlg.open && items[idx] === m) go(1); }, 1100);
  };
  const rateKey = (m, v) => {
    const wasSeen = !!state.library[keyOf(m)]?.seen;
    setLib(m, starsPatch(v));
    if (!wasSeen) seenTogether(m);
    announce(`${m.title} : ${starsText(v)}`);
    drawInfo(m);
    afterRate(m, v);
  };

  const show = async () => {
    clearTimeout(rateTimer);
    const m = items[idx];
    const t = (dlg._slide = (dlg._slide || 0) + 1);
    body.querySelector('.zap-count').textContent = `${idx + 1} / ${items.length}`;
    drawInfo(m);
    stage.innerHTML = m.backdrop_path ? `<img class="zap-still" src="${img(m.backdrop_path, 'w780')}" alt="">` : '';
    const key = await zapTrailer(m);
    if (t === dlg._slide && dlg.open) drawInfo(m);
    [1, 2].forEach((k) => items[idx + k] && zapTrailer(items[idx + k]));
    if (t !== dlg._slide || token !== dlg._token || !dlg.open) return;
    // Pas de bande-annonce : on passe (dans le sens du zapping) ; tout au bout, on le dit.
    if (!key) {
      items.splice(idx, 1);
      if (!items.length) { empty('Aucune bande-annonce trouvée.'); return; }
      if (idx >= items.length || (dir < 0 && idx > 0)) idx = Math.max(0, idx - (dir < 0 ? 1 : 0));
      idx = Math.min(idx, items.length - 1);
      show();
      return;
    }
    stage.innerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${esc(key)}?autoplay=1&rel=0&playsinline=1&enablejsapi=1&origin=${encodeURIComponent(location.origin)}"
      title="${esc(`Bande-annonce · ${m.title}`)}" allow="autoplay; fullscreen; picture-in-picture; encrypted-media" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>`;
    const frame = stage.querySelector('iframe');
    cur = { m, at: Date.now() };
    // Suivre l'état du lecteur YouTube (fin de vidéo → bande-annonce suivante ; vidéo refusée → on passe).
    frame.onload = () => {
      frame.contentWindow?.postMessage(JSON.stringify({ event: 'listening', id: t, channel: 'widget' }), '*');
      frame.contentWindow?.postMessage(JSON.stringify({ event: 'command', func: 'addEventListener', args: ['onStateChange'], id: t, channel: 'widget' }), '*');
    };
  };

  const go = (d) => {
    const next = idx + d;
    if (next < 0) return;
    if (next >= items.length) { toast('Fin du zapping.'); return; }
    leave({ forward: d > 0 });
    dir = d;
    idx = next;
    show();
  };

  const onMessage = (e) => {
    const frame = stage.querySelector('iframe');
    if (!frame || e.source !== frame.contentWindow) return;
    let d;
    try { d = typeof e.data === 'string' ? JSON.parse(e.data) : e.data; } catch { return; }
    const ended = (d?.event === 'onStateChange' && d.info === 0) || (d?.event === 'infoDelivery' && d.info?.playerState === 0);
    if (ended) leave({ ended: true });
    if (d?.event === 'onError') cur = null; // vidéo refusée : pas un avis
    if (ended || d?.event === 'onError') go(1);
  };
  const onKey = (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey || /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName)) return;
    const k = e.key;
    if (['ArrowDown', 'ArrowRight', 'j', 'PageDown'].includes(k)) go(1);
    else if (['ArrowUp', 'ArrowLeft', 'k', 'PageUp'].includes(k)) go(-1);
    else if (k === 'v') info.querySelector('.zap-want')?.click();
    else if (k === 'd') info.querySelector('.zap-seen')?.click();
    else if (/^[1-5]$/.test(k) && items[idx]) rateKey(items[idx], Number(k));
    else return;
    e.preventDefault();
  };
  const onWheel = (e) => {
    if (Math.abs(e.deltaY) < 30 || Date.now() < lock) return;
    lock = Date.now() + 700;
    go(e.deltaY > 0 ? 1 : -1);
  };
  let touchY = null;
  const onTouchStart = (e) => { touchY = e.touches[0].clientY; };
  const onTouchEnd = (e) => {
    if (touchY === null) return;
    const dy = e.changedTouches[0].clientY - touchY;
    touchY = null;
    if (Math.abs(dy) > 60) go(dy < 0 ? 1 : -1);
  };

  dlg._cleanup?.();
  window.addEventListener('message', onMessage);
  dlg.addEventListener('keydown', onKey);
  dlg.addEventListener('wheel', onWheel, { passive: true });
  dlg.addEventListener('touchstart', onTouchStart, { passive: true });
  dlg.addEventListener('touchend', onTouchEnd);
  dlg._cleanup = () => {
    window.removeEventListener('message', onMessage);
    dlg.removeEventListener('keydown', onKey);
    dlg.removeEventListener('wheel', onWheel);
    dlg.removeEventListener('touchstart', onTouchStart);
    dlg.removeEventListener('touchend', onTouchEnd);
    dlg._cleanup = null;
  };
  dlg.onclose = () => { clearTimeout(rateTimer); leave(); dlg._token += 1; body.innerHTML = ''; dlg._cleanup?.(); }; // coupe le son
  show();
  info.querySelector('.zap-next')?.focus();
}

async function renderNew() {
  const token = ++newToken;
  const body = $('#new-body');
  const bar = $('#new-toolbar');
  $('#new-tabs').querySelectorAll('button').forEach((b) => {
    const on = b.dataset.new === newTab;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', on);
  });
  bar.innerHTML = '';
  bar.hidden = true;
  body.innerHTML = `<div class="grid">${skeletons(12)}</div>`;
  try {
    if (newTab === 'subs') await renderNewSubs(body, bar, token);
    else if (newTab === 'leaving') await renderLeaving(body, bar, token);
    else if (newTab === 'calendar') await renderCalendar(body, token);
    else if (newTab === 'tv') await renderTv(body, bar, token);
    else await renderCinema(body, bar, token);
  } catch (err) {
    if (token === newToken) body.innerHTML = `<p class="empty error">${esc(err.message)}</p>`;
  }
}

// « Sur mes abos » : arrivées des 7 derniers jours (JustWatch), par jour.
async function renderNewSubs(body, bar, token) {
  const count = $('#new-count');
  if (!myProviderIds().some((id) => id > 0)) {
    count.textContent = '';
    body.innerHTML = '<p class="empty">Coche tes abonnements dans Réglages pour voir ce qui arrive dessus.</p>';
    return;
  }
  const { items = [] } = await getJson('/api/new?days=7');
  if (token !== newToken) return;
  const all = items.filter((m) => !(m.genre_ids || []).some((g) => TV_JUNK.includes(g))).map((m) => norm(m));
  // Une pastille par service (« Netflix » et « Netflix Standard with Ads » = Netflix).
  const provs = [...new Map(all.flatMap((m) => m.providers).map((p) => [cleanName(p.name), p])).values()].sort((a, b) => cleanName(a.name).localeCompare(cleanName(b.name)));
  const nameOf = new Map(all.flatMap((m) => m.providers).map((p) => [p.id, cleanName(p.name)]));
  if (newFilter.provider && !provs.some((p) => p.id === newFilter.provider)) newFilter.provider = 0;
  bar.hidden = !all.length;
  const draw = () => {
    bar.innerHTML = `${segHtml('media', [['all', 'Tout'], ['movie', 'Films'], ['tv', 'Séries']], newFilter.media, 'Type')}
      ${provs.length > 1 ? segHtml('provider', [[0, 'Toutes'], ...provs.map((p) => [p.id, cleanName(p.name)])], newFilter.provider, 'Plateforme') : ''}<span class="spacer"></span>${sortHtml('subs', "Jour d'arrivée", ['rating', 'popular', 'new', 'old', 'title'])}`;
    bindSort(bar, draw);
    const list = all
      .filter((m) => newFilter.media === 'all' || m.media === newFilter.media)
      .filter((m) => !newFilter.provider || m.providers.some((p) => nameOf.get(p.id) === nameOf.get(newFilter.provider)))
      .filter((m) => !seenByOthers(m))
      .sort((a, b) => b.date.localeCompare(a.date) || (b.popularity || 0) - (a.popularity || 0))
      .map((m) => ({ ...m, _arrivals: m.providers, _role: [[...new Set(m.providers.map((p) => cleanName(p.name)))].join(', '), m.season ? `Saison ${m.season}` : ''].filter(Boolean).join(' · ') }));
    count.textContent = all.length ? `${plural(list.length, 'arrivée')} sur 7 jours` : '';
    if (sortOf('subs') && list.length) { renderFlat(body, sortItems(list, sortOf('subs'))); return; }
    const days = [...new Set(list.map((m) => m.date))];
    renderGroups(body, days.map((d) => ({ title: dayLabel(d), items: list.filter((m) => m.date === d) })),
      all.length ? 'Rien pour ce filtre.' : 'Rien de neuf sur tes abonnements cette semaine.');
  };
  bar.onclick = (e) => {
    const b = e.target.closest('[data-v]');
    if (!b) return;
    const k = b.closest('[data-k]').dataset.k;
    newFilter[k] = k === 'provider' ? Number(b.dataset.v) : b.dataset.v;
    draw();
  };
  draw();
}

// « Bientôt retirés » : ma liste qui quitte mes abonnements + derniers jours du replay.
async function renderLeaving(body, bar, token) {
  const mine = new Set(myProviderIds());
  const today = isoDay(0);
  const watched = Object.values(state.library).filter((e) => !e.seen && (e.watchlist || (e.media === 'tv' && e.follow)));
  const mineLeaving = [];
  await mapLimit(watched, 6, async (e) => {
    const { leaving = [] } = await linksFull(e);
    // Départs dans les 30 jours (JustWatch annonce parfois des dates à plusieurs mois).
    const soon = leaving.filter((l) => mine.has(l.id) && l.until.slice(0, 10) >= today && daysLeft(l.until) <= 30).sort((a, b) => a.until.localeCompare(b.until))[0];
    if (soon) mineLeaving.push({ ...e, _until: soon.until, _role: `Quitte ${cleanName(soon.name)} le ${dayMonth(soon.until)}` });
  });
  if (token !== newToken) return;
  mineLeaving.sort((a, b) => a._until.localeCompare(b._until));
  const inList = new Set(mineLeaving.map(keyOf));
  // Tout ce qui quitte mes abonnements dans les 30 jours (hors titres déjà dans ma liste).
  const subs = myProviderIds().some((id) => id > 0)
    ? ((await getJson('/api/leaving?days=30').catch(() => ({}))).items || [])
      .filter((m) => !(m.genre_ids || []).some((g) => TV_JUNK.includes(g)))
      .map((m) => norm(m))
      .filter((m) => !inList.has(keyOf(m)))
      .map((m) => {
        const names = [...new Set(m.providers.map((p) => cleanName(p.name)))].join(', ');
        return { ...m, _until: m.until, _role: `Quitte ${names} ${daysLeft(m.until) === 0 ? "aujourd'hui" : `le ${dayMonth(m.until)}`}` };
      })
      .sort((a, b) => a._until.localeCompare(b._until) || (b.popularity || 0) - (a.popularity || 0))
    : [];
  if (token !== newToken) return;
  const replay = [...state.replay.values()]
    .map((m) => {
      const o = m.replays.filter((x) => mine.has(x.provider_id) && x.until && daysLeft(x.until) >= 0 && daysLeft(x.until) <= 14)
        .sort((a, b) => b.until.localeCompare(a.until))[0];
      return o && { ...m, _until: o.until, _role: daysLeft(o.until) === 0 ? "Dernier jour aujourd'hui" : `Jusqu'au ${dayMonth(o.until)}` };
    })
    .filter(Boolean)
    .sort((a, b) => a._until.localeCompare(b._until))
    .slice(0, 60);
  $('#new-count').textContent = plural(mineLeaving.length + subs.length + replay.length, 'titre');
  const week = subs.filter((m) => daysLeft(m._until) <= 7);
  const groups = [
    { title: 'Dans ta liste', items: mineLeaving },
    { title: 'Quittent tes services cette semaine', items: week },
    { title: 'Quittent tes services d’ici 30 jours', items: subs.filter((m) => daysLeft(m._until) > 7) },
    { title: 'Derniers jours en replay', items: replay },
  ];
  // Les groupes restent (ils disent l'urgence) : le tri s'applique dans chacun.
  bar.hidden = !groups.some((g) => g.items.length > 1);
  const draw = () => {
    bar.innerHTML = `<span class="spacer"></span>${sortHtml('leaving', 'Date de départ', ['rating', 'new', 'old', 'title'])}`;
    bindSort(bar, draw);
    renderGroups(body, groups.map((g) => ({ ...g, items: sortItems(g.items, sortOf('leaving')) })), 'Aucun départ annoncé prochainement sur tes services.');
  };
  draw();
}

// « À la télé » : films au programme de la TNT gratuite (et de Canal+ si abonné), guide XMLTV ~8 jours.
let tvGuide = null; // { at, promise }
const tvList = () => {
  if (!tvGuide || Date.now() - tvGuide.at > 15 * 60_000) {
    tvGuide = { at: Date.now(), promise: getJson('/api/tv').catch((err) => { tvGuide = null; throw err; }) };
  }
  return tvGuide.promise;
};
const localDay = (ms) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const clock = (ms) => new Date(ms).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }).replace(':', 'h');
const weekDay = (ms) => {
  const t = new Date(ms).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  return t[0].toUpperCase() + t.slice(1);
};
// « ce soir à 21h10 », « demain à 13h35 », « mardi 21 octobre à 21h10 ».
function airWhen(ms) {
  const day = localDay(ms);
  const at = `à ${clock(ms)}`;
  if (day === isoDay(0)) return `${new Date(ms).getHours() >= 18 ? 'ce soir' : "aujourd'hui"} ${at}`;
  if (day === isoDay(1)) return `demain ${at}`;
  return `${weekDay(ms).toLowerCase()} ${at}`;
}
// Jour court devant l'heure, quand la grille n'est plus découpée par jour (« sam. 27 »).
const shortDay = (ms) => (localDay(ms) === isoDay(0) ? 'Auj.' : new Date(ms).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric' }));
const tvDayLabel = (day, ms) => (day === isoDay(0) ? "Aujourd'hui" : day === isoDay(1) ? 'Demain' : weekDay(ms));

function airingIcs(m, a) {
  const minutes = a.stop ? Math.round((a.stop - a.start) / 60_000) : 120;
  const ics = toIcs({ title: `${m.title} sur ${a.channel.name}`, start: new Date(a.start), minutes, location: a.channel.name,
    description: [m.overview, `Diffusion sur ${a.channel.name}`].filter(Boolean).join('\n'), uid: `tv-${m.id}-${a.channel.id}-${a.start}@films.local` });
  downloadIcs(ics, `${m.title} - ${a.channel.name} ${localDay(a.start)}`);
}

async function renderTv(body, bar, token) {
  const { items = [] } = await tvList();
  if (token !== newToken) return;
  const now = Date.now();
  const all = items.map((m) => norm(m, 'movie'));
  const listed = (m) => Boolean(state.library[keyOf(m)]?.watchlist) && !state.library[keyOf(m)]?.seen;
  // Abonné Canal+ : ses chaînes sont dans le guide, mais la TNT gratuite reste le choix par défaut.
  const paid = all.some((m) => m.airings.some((a) => !a.free));
  bar.hidden = !all.length;
  const draw = () => {
    bar.innerHTML = `${segHtml('tv', [['all', 'Tous'], ['prime', 'En soirée'], ['good', 'Bien notés'], ['list', 'Ma liste']], newFilter.tv, 'Films à la télé')}
      ${paid ? segHtml('tvch', [['free', 'TNT gratuite'], ['all', 'Avec Canal+']], newFilter.tvch, 'Chaînes') : ''}<span class="spacer"></span>${sortHtml('tv', 'Heure de diffusion', ['rating', 'popular', 'new', 'old', 'title'])}`;
    bindSort(bar, draw);
    const flat = Boolean(sortOf('tv'));
    const f = newFilter.tv;
    const keep = (a) => (a.stop || a.start + 5400_000) > now && (!paid || newFilter.tvch !== 'free' || a.free)
      && (f !== 'prime' || (new Date(a.start).getHours() >= 20 && new Date(a.start).getHours() < 23));
    const list = all
      .filter((m) => (f !== 'good' || (m.vote_count >= 200 && m.vote_average >= 7)) && (f !== 'list' || listed(m)))
      .filter((m) => !(state.library[keyOf(m)]?.rating === 'down') && !seenByOthers(m))
      .map((m) => {
        const next = m.airings.find(keep);
        if (!next) return null;
        return { ...m, _air: next };
      })
      .filter(Boolean)
      .sort((a, b) => a._air.start - b._air.start || (b.popularity || 0) - (a.popularity || 0));
    const mine = list.filter(listed).length;
    $('#new-count').textContent = list.length ? `${plural(list.length, 'film')} sur 8 jours${mine && f !== 'list' ? ` · ${mine} de ta liste` : ''}` : '';
    const days = [...new Set(list.map((m) => localDay(m._air.start)))];
    if (flat && list.length) renderFlat(body, sortItems(list, sortOf('tv')));
    else renderGroups(body, days.map((d) => {
      const group = list.filter((m) => localDay(m._air.start) === d);
      return { title: tvDayLabel(d, group[0]._air.start), items: group };
    }), f === 'list' ? 'Aucun film de ta liste « À voir » au programme cette semaine.' : all.length ? 'Rien pour ce filtre.' : 'Programme TV indisponible pour le moment.');
    // Diffusion sous chaque carte : heure, chaîne, autres diffusions, bouton Agenda.
    const byKey = new Map(list.map((m) => [keyOf(m), m]));
    body.querySelectorAll('.card').forEach((el) => {
      const m = byKey.get(el.dataset.key);
      if (!m) return;
      const row = document.createElement('div');
      row.className = 'tv-air';
      const others = m.airings.filter((a) => a !== m._air && a.start > m._air.start);
      row.innerHTML = `<time datetime="${new Date(m._air.start).toISOString()}">${m._air.start <= now ? 'En cours' : `${flat ? `${shortDay(m._air.start)} ` : ''}${clock(m._air.start)}`}</time>${m._air.start <= now && LIVE[m._air.channel.id] ? `<a class="tv-chan live" href="${LIVE[m._air.channel.id]}" target="_blank" rel="noopener" title="Regarder en direct">${esc(m._air.channel.name)}</a>` : `<span class="tv-chan">${esc(m._air.channel.name)}</span>`}
        ${others.length ? `<span class="tv-more" title="${esc(others.map((a) => `${weekDay(a.start)} à ${clock(a.start)} sur ${a.channel.name}`).join('\n'))}">+${others.length}</span>` : ''}
        <button type="button" class="tv-ics" aria-label="Ajouter à l'agenda : ${esc(m.title)}, ${esc(airWhen(m._air.start))} sur ${esc(m._air.channel.name)}" title="Ajouter à l'agenda">${icon('calendar')}</button>`;
      row.querySelector('.live')?.addEventListener('click', (e) => e.stopPropagation());
      row.querySelector('.tv-ics').onclick = (e) => { e.stopPropagation(); airingIcs(m, m._air); };
      el.querySelector('.meta').append(row);
    });
    body.insertAdjacentHTML('afterbegin', `<nav class="live-strip" aria-label="Regarder en direct"><span>En direct</span>${LIVE_NAMES.map(([id, name]) => `<a class="pill" href="${LIVE[id]}" target="_blank" rel="noopener">${esc(name)}</a>`).join('')}</nav>`);
    if (list.length) body.insertAdjacentHTML('beforeend', '<p class="tv-source">Programme : XML TV Fr (guide communautaire), chaînes de la TNT gratuite. Rapprochement par titre, quelques films peuvent manquer.</p>');
  };
  bar.onclick = (e) => {
    const b = e.target.closest('[data-v]');
    const k = b?.closest('[data-k]')?.dataset.k;
    if (!k || b.dataset.v === newFilter[k]) return;
    newFilter[k] = b.dataset.v;
    draw();
  };
  draw();
}

// « Au cinéma » : à l'affiche et prochaines sorties en France.
async function renderCinema(body, bar, token) {
  bar.hidden = false;
  const city = state.settings.city;
  bar.innerHTML = `${segHtml('cinema', [['now', "À l'affiche"], ['soon', 'Bientôt']], newFilter.cinema, 'Cinéma')}<span class="spacer"></span>
    ${city ? `<button type="button" class="link cine-city" title="Changer de ville">${icon('pin')}${esc(city.name)}</button>` : ''}`;
  bar.querySelector('.cine-city')?.addEventListener('click', () => { delete state.settings.city; saveSettings(); renderNew(); });
  body.innerHTML = `<section class="cine-near" aria-label="Cinémas près de chez moi"></section><div class="toolbar cine-head"></div><div class="grid">${skeletons(12)}</div>`;
  bindCinemas(body.querySelector('.cine-near'));
  bar.onclick = (e) => {
    const b = e.target.closest('[data-v]');
    if (!b || b.dataset.v === newFilter.cinema) return;
    newFilter.cinema = b.dataset.v;
    renderNew();
  };
  const soon = newFilter.cinema === 'soon';
  const path = soon ? 'movie/upcoming' : 'movie/now_playing';
  const pages = await Promise.all([1, 2, 3].map((page) => tmdb(path, { region: state.region, page }).catch(() => ({ results: [] }))));
  if (token !== newToken) return;
  const today = isoDay(0);
  let list = [...new Map(pages.flatMap((d) => d.results || []).map((m) => [m.id, norm(m, 'movie')])).values()];
  if (soon) {
    list = list.filter((m) => m.release_date > today).sort((a, b) => a.release_date.localeCompare(b.release_date));
    list.forEach((m) => { m._role = `Sortie le ${dayMonth(m.release_date)}`; m._cinema = 'Bientôt en salle'; });
  } else {
    list.sort((a, b) => b.popularity - a.popularity);
    list.forEach((m) => { m._cinema = 'En salle'; });
  }
  $('#new-count').textContent = plural(list.length, 'film');
  // Le menu est posé juste au-dessus des affiches : trier ne recharge pas les séances.
  const head = body.querySelector('.cine-head');
  const view = soon ? 'soon' : 'cinema';
  const draw = () => {
    head.innerHTML = `<h2 class="group-title">${soon ? 'Prochaines sorties' : 'Tous les films à l’affiche'}</h2><span class="spacer"></span>
      ${list.length > 1 ? (soon ? sortHtml(view, 'Date de sortie', ['popular', 'title']) : sortHtml(view, 'Les plus populaires', ['rating', 'new', 'old', 'title'])) : ''}`;
    bindSort(head, draw);
    renderGrid(body.querySelector(':scope > .grid'), sortItems(list, sortOf(view)),
      { empty: soon ? 'Aucune sortie annoncée.' : 'Aucun film à l’affiche.' });
  };
  draw();
}

// Cinémas proches de la ville choisie, puis programme de la salle sélectionnée (Allociné), sur 7 jours.
const cine = { date: null, token: 0 };
function bindCinemas(box) {
  const city = state.settings.city;
  if (!city) {
    cityForm(box, () => renderNew(), 'Choisis ta ville pour voir les cinémas proches et leurs séances.');
    return;
  }
  const t = ++cine.token;
  box.innerHTML = `<div class="cine-theaters pills" role="group" aria-label="Cinémas"><div class="sk sk-line"></div></div><div class="cine-program"></div>`;
  getJson(`/api/theaters?city=${city.id}`).catch(() => ({ theaters: [] })).then(({ theaters = [] }) => {
    if (t !== cine.token || !box.isConnected) return;
    const pills = box.querySelector('.cine-theaters');
    if (!theaters.length) {
      pills.innerHTML = `<p class="note">Aucun cinéma trouvé près de ${esc(city.name)}.</p>`;
      return;
    }
    const current = () => state.settings.theater?.id;
    const draw = () => {
      const card = state.settings.card;
      pills.innerHTML = sortByCard(theaters, card).map((th) => {
        const ok = card && cardAccepts(card, th.name);
        return `<button type="button" class="pill${th.id === current() ? ' on' : ''}${ok ? ' card-ok' : ''}" data-theater="${esc(th.id)}" aria-pressed="${th.id === current()}" title="${esc([th.address, ok ? 'Inclus avec ta carte' : ''].filter(Boolean).join(' · '))}">${ok ? icon('ticket') : ''}${esc(th.name)}</button>`;
      }).join('');
    };
    draw();
    pills.onclick = (e) => {
      const id = e.target.closest('[data-theater]')?.dataset.theater;
      if (!id) return;
      const th = theaters.find((x) => x.id === id);
      state.settings.theater = id === current() ? undefined : { id: th.id, name: th.name, address: th.address };
      if (!state.settings.theater) delete state.settings.theater;
      saveSettings();
      draw();
      loadProgram(box.querySelector('.cine-program'));
    };
    loadProgram(box.querySelector('.cine-program'));
  });
}

async function loadProgram(box) {
  const th = state.settings.theater;
  const t = ++cine.token;
  if (!th) {
    box.innerHTML = '<p class="note">Choisis un cinéma pour voir son programme.</p>';
    return;
  }
  const days = Array.from({ length: 7 }, (_, i) => isoDay(i));
  if (!days.includes(cine.date)) cine.date = days[0];
  const label = (d, i) => (i === 0 ? 'Auj.' : i === 1 ? 'Demain' : new Date(`${d}T12:00`).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric' }));
  box.innerHTML = `<div class="st-head">
      <div class="st-days" role="group" aria-label="Jour">${days.map((d, i) => `<button type="button" class="pill${d === cine.date ? ' on' : ''}" data-date="${d}" aria-pressed="${d === cine.date}">${label(d, i)}</button>`).join('')}</div>
      <small class="cine-address">${esc(th.address || '')}${cardBadge(th.name)}</small>
    </div>
    <div class="st-list" aria-live="polite"><div class="sk sk-line"></div><div class="sk sk-line short"></div></div>`;
  box.querySelector('.st-days').onclick = (e) => {
    const d = e.target.closest('[data-date]')?.dataset.date;
    if (d && d !== cine.date) { cine.date = d; loadProgram(box); }
  };
  const d = await getJson(`/api/theater?id=${encodeURIComponent(th.id)}&date=${cine.date}`).catch(() => ({ movies: [], error: true }));
  if (t !== cine.token || !box.isConnected) return;
  const now = Date.now() - 5 * 60_000;
  const movies = (d.movies || []).map((m) => ({ ...m, times: m.times.filter((x) => new Date(x.at).getTime() > now) })).filter((m) => m.times.length);
  const list = box.querySelector('.st-list');
  const allo = d.url ? `<a class="more-link" target="_blank" rel="noopener" href="${esc(d.url)}">Programme complet sur Allociné${icon('arrow-up-right')}</a>` : '';
  if (!movies.length) {
    list.innerHTML = `<p class="note">${d.error ? 'Programme indisponible pour le moment.' : 'Plus de séance ce jour-là.'}${d.nextDate && d.nextDate.slice(0, 10) > cine.date ? ` Prochaines séances le ${longDay(d.nextDate)}.` : ''}</p>${allo}`;
    return;
  }
  list.innerHTML = movies.map((m) => `<div class="theater prog">
      <button type="button" class="prog-title" data-q="${esc(m.title)}" data-year="${m.year || ''}">
        ${m.poster ? `<img src="${esc(m.poster.replace('/img/', '/r_120_x/img/'))}" alt="" loading="lazy">` : '<span class="ph"></span>'}
        <span class="theater-name"><b>${esc(m.title)}</b><small>${esc([m.runtime, ...m.genres].filter(Boolean).join(' · '))}</small></span>
      </button>
      <div class="times">${m.times.map((x) => timeButton(x, { title: m.title, place: [th.name, th.address].filter(Boolean).join(', '), minutes: parseRuntime(m.runtime) })).join('')}</div>
    </div>`).join('') + allo;
  // Titre → fiche du film (recherche TMDB par titre et année).
  list.onclick = async (e) => {
    const b = e.target.closest('.prog-title');
    if (!b) return;
    const r = await tmdb('search/movie', { query: b.dataset.q, ...(b.dataset.year ? { primary_release_year: b.dataset.year } : {}) }).catch(() => null);
    const hit = r?.results?.[0] || (await tmdb('search/movie', { query: b.dataset.q }).catch(() => null))?.results?.[0];
    if (hit) openTitle('movie', hit.id);
    else location.hash = `#recherche/${encodeURIComponent(b.dataset.q)}`;
  };
}

// ─── Alertes ─────────────────────────────────────────────────────────────────

let alerts = [];
const ago = (t) => {
  const m = Math.round((Date.now() - t) / 60000);
  return m < 60 ? `${Math.max(1, m)} min` : m < 1440 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} j`;
};
function alertText(a) {
  if (a.person) {
    const who = a.person.name;
    if (a.type === 'announce') return `Nouveau projet de ${who}${a.date ? ` · sortie le ${longDay(a.date)}` : ''}`;
    if (a.type === 'cinema') return `${who} · au cinéma depuis le ${dayMonth(a.date)}`;
    if (a.type === 'arrival') return `${who} · arrive sur ${cleanName(a.provider.name)}`;
  }
  if (a.type === 'arrival') return `Arrive sur ${cleanName(a.provider.name)}`;
  if (a.type === 'leaving') return `Quitte ${cleanName(a.provider.name)} le ${dayMonth(a.until)}`;
  if (a.type === 'season') return `Nouvelle saison : saison ${a.season}`;
  if (a.type === 'episode') return `Nouvel épisode : ${epCode(a.season, a.episode)}`;
  if (a.type === 'tv') return `À la télé ${airWhen(a.start)} sur ${a.channel}`;
  return '';
}

async function loadAlerts() {
  try {
    alerts = (await getJson('/api/alerts')).alerts || [];
  } catch {
    return;
  }
  updateBell();
  notifyNew();
  if (!$('#alerts-pop').hidden) renderAlertsPop();
}

// Ce que je montre : sans les périmées ni les doublons de variantes « avec pub ».
const shownAlerts = () => foldAlerts(alerts);

function updateBell() {
  const unread = shownAlerts().filter((a) => !a.read).length;
  const el = $('#alerts-count');
  el.hidden = !unread;
  el.textContent = unread > 9 ? '9+' : unread;
  $('#alerts-btn').setAttribute('aria-label', unread ? `Alertes, ${plural(unread, 'non lue', 'non lues')}` : 'Alertes');
  renderAlertStrip();
}

// Bandeau discret en tête de l'accueil : les alertes non lues, sans avoir à penser à la cloche.
function renderAlertStrip() {
  const box = $('#alert-strip');
  if (!box) return;
  const fresh = shownAlerts().filter((a) => !a.read);
  box.hidden = !fresh.length;
  if (!fresh.length) { box.innerHTML = ''; return; }
  box.innerHTML = `${icon('bell')}<ul>${fresh.slice(0, 3).map((a) => `<li><button type="button" class="as-item" data-id="${esc(a.id)}"><b>${esc(a.title)}</b> ${esc(alertText(a).replace(/^./, (c) => c.toLowerCase()))}</button></li>`).join('')}</ul>
    ${fresh.length > 3 ? `<button type="button" class="link as-more">${plural(fresh.length - 3, 'autre')}</button>` : ''}
    <button type="button" class="icon-btn as-close" title="Tout marquer lu" aria-label="Tout marquer lu">${icon('close')}</button>`;
  box.querySelectorAll('.as-item').forEach((b) => {
    b.onclick = () => {
      const a = shownAlerts().find((x) => x.id === b.dataset.id);
      if (!a) return;
      readAlerts([a]);
      openTitle(a.media, a.tmdbId);
    };
  });
  box.querySelector('.as-more')?.addEventListener('click', (e) => { e.stopPropagation(); openAlerts(); });
  box.querySelector('.as-close').onclick = () => readAlerts(shownAlerts());
}

// Marque lues des lignes affichées (avec toutes les alertes qu'elles regroupent).
function readAlerts(rows) {
  const ids = new Set(rows.flatMap((a) => a.ids || [a.id]));
  let changed = false;
  for (const a of alerts) if (ids.has(a.id) && !a.read) { a.read = true; changed = true; }
  if (!changed) return;
  updateBell();
  markRead([...ids]);
}

const markRead = (read) => fetch('/api/alerts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ read }) })
  .then((r) => r.json()).then((d) => { alerts = d.alerts || alerts; updateBell(); }).catch(() => {});

function renderAlertsPop() {
  const pop = $('#alerts-pop');
  const canAsk = 'Notification' in window && Notification.permission === 'default';
  const shown = shownAlerts();
  const unread = shown.some((a) => !a.read);
  const follows = state.settings.follows || [];
  pop.innerHTML = `<div class="pop-head"><h2>Alertes</h2>${unread ? '<button type="button" class="link mark-all">Tout marquer lu</button>' : ''}</div>
    ${canAsk ? `<button type="button" class="btn small notif-on">${icon('bell')}Activer les notifications</button>` : ''}
    ${shown.length ? `<ol class="alert-list">${shown.slice(0, 50).map((a) => `<li><button type="button" class="alert${a.read ? '' : ' unread'}" data-id="${esc(a.id)}">
        ${a.poster_path ? `<img src="${img(a.poster_path, 'w92')}" alt="" loading="lazy">` : '<span class="ph"></span>'}
        <span class="alert-text"><b>${esc(a.title)}</b><small>${esc(alertText(a))}</small></span>
        <time datetime="${new Date(a.at).toISOString()}">${ago(a.at)}</time></button></li>`).join('')}</ol>`
    : '<p class="empty small">Rien de neuf. Tes titres « À voir », tes séries et les personnes que tu suis sont surveillés : arrivées, départs, nouvelles saisons et épisodes, diffusions à la télé, nouveaux projets et sorties en salle.</p>'}
    ${follows.length ? `<p class="pop-follows">Personnes suivies : ${follows.map((x) => `<a href="#personne/${x.id}">${esc(x.name)}</a>`).join(', ')}</p>` : ''}`;
  pop.querySelectorAll('.pop-follows a').forEach((l) => { l.onclick = () => closeAlerts(); });
  pop.querySelector('.mark-all')?.addEventListener('click', async () => {
    alerts.forEach((a) => { a.read = true; });
    updateBell();
    renderAlertsPop();
    await markRead('all');
  });
  pop.querySelector('.notif-on')?.addEventListener('click', async () => {
    await Notification.requestPermission();
    renderAlertsPop();
  });
  pop.querySelectorAll('.alert').forEach((b) => {
    b.onclick = () => {
      const a = shownAlerts().find((x) => x.id === b.dataset.id);
      closeAlerts();
      if (!a) return;
      openTitle(a.media, a.tmdbId);
    };
  });
}

function openAlerts() {
  const pop = $('#alerts-pop');
  closeWho();
  renderAlertsPop();
  pop.hidden = false;
  $('#alerts-btn').setAttribute('aria-expanded', 'true');
  (pop.querySelector('.alert, button') || pop).focus();
}
function closeAlerts() {
  const pop = $('#alerts-pop');
  if (pop.hidden) return;
  pop.hidden = true;
  $('#alerts-btn').setAttribute('aria-expanded', 'false');
  readAlerts(shownAlerts()); // la liste a été ouverte : tout est vu
}

// Notifications système (si autorisées) : une fois par alerte, seulement les récentes.
function notifyNew() {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const done = new Set(store.get('films.notified') || []);
  const fresh = shownAlerts().filter((a) => !a.read && !a.ids.some((id) => done.has(id)) && Date.now() - a.at < 864e5).slice(0, 3);
  for (const a of fresh) {
    try {
      const n = new Notification(a.title, { body: alertText(a), icon: a.poster_path ? img(a.poster_path, 'w92') : undefined, tag: a.id });
      n.onclick = () => { window.focus(); openTitle(a.media, a.tmdbId); n.close(); };
    } catch { /* notifications indisponibles (Safari sans PWA…) */ }
  }
  for (const a of alerts) done.add(a.id);
  store.set('films.notified', [...done].slice(-300));
}

function bindAlerts() {
  const btn = $('#alerts-btn');
  btn.onclick = (e) => {
    e.stopPropagation();
    if ($('#alerts-pop').hidden) openAlerts();
    else closeAlerts();
  };
  document.addEventListener('click', (e) => {
    if (!$('#alerts-pop').hidden && !e.target.closest('#alerts-pop, #alerts-btn')) closeAlerts();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('#alerts-pop').hidden) { closeAlerts(); btn.focus(); }
  });
  loadAlerts();
  // Le serveur relance une vérification si la dernière a plus de 6 h : on relit une minute après, puis toutes les 30 min.
  setTimeout(loadAlerts, 60_000);
  setInterval(loadAlerts, 30 * 60_000);
}

// ─── Profils : les goûts de mes proches, « Qui regarde ? » ───────────────────
//
// data/people.json : { [id]: { id, name, color, createdAt, library: { 'movie:27205': entrée } } }.
// « Moi » = ma bibliothèque (jamais modifiée ici). Les spectateurs actifs (moi + proches cochés) sont gardés
// dans le navigateur : Pour toi mélange leurs goûts, Ce soir en tient compte, les titres vus par l'un d'eux disparaissent.

const PEOPLE_COLORS = ['#0a84ff', '#ff375f', '#30d158', '#ff9f0a', '#bf5af2', '#5ac8fa', '#ffd60a', '#ac8e68'];
const savePeople = debounce(() => putJson('/api/people', state.people), 300);
const peopleList = () => Object.values(state.people).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
const asMember = (p) => ({ id: p.id, name: p.name, color: p.color, lib: p.library || {} });
const meMember = () => ({ id: ME, name: 'Moi', lib: state.library, signals: state.signals });
const watcherIds = () => (store.get('films.who') || []).filter((id) => state.people[id]);
const watchers = () => [meMember(), ...watcherIds().map((id) => asMember(state.people[id]))];
// Vu (ou rejeté) par un des proches qui regardent avec moi.
const seenByOthers = (m) => { const others = watchers().slice(1); return others.length > 0 && seenByAny(others, keyOf(m)); };
const listFr = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} et ${xs.at(-1)}` : xs[0] || '');
const starsText = (s) => `${String(s).replace('.', ',')}/5`;

function avatar(p, cls = '') {
  if (p.id === ME) return `<span class="pf-av me${cls ? ` ${cls}` : ''}" aria-hidden="true">${icon('person')}</span>`;
  return `<span class="pf-av${cls ? ` ${cls}` : ''}" style="--c:${esc(p.color || PEOPLE_COLORS[0])}" aria-hidden="true">${esc(initials(p.name))}</span>`;
}

// Résumé d'un profil : « 48 films · compatibilité 82 % ».
function personSummary(p) {
  const n = Object.keys(p.library || {}).length;
  const c = compatibility(state.library, p.library);
  return [n ? plural(n, 'film') : 'Aucun film', c ? `compatibilité ${c.pct} %` : ''].filter(Boolean).join(' · ');
}

function setWatchers(ids) {
  store.set('films.who', ids);
  renderWhoBtn();
  if (!$('#who-pop').hidden) renderWhoPop();
  refreshView();
}

// Entrée compacte d'un proche : de quoi recommander (genres, année, langue) et afficher (affiche, titre).
function personEntry(m) {
  const { media = 'movie', id, title, poster_path, release_date, original_language } = m;
  const genre_ids = m.genre_ids || (m.genres || []).map((g) => g.id);
  return { media, id, title, poster_path, release_date, genre_ids, original_language, seen: true, rating: null, seenAt: Date.now() };
}

// patch null : retire le titre ; sinon le marque vu (+ avis). Un avis manuel remplace les étoiles importées.
function setPersonLib(pid, m, patch) {
  const p = state.people[pid];
  if (!p) return;
  const lib = (p.library ||= {});
  const key = keyOf(m);
  if (patch === null) delete lib[key];
  else {
    const e = (lib[key] ||= personEntry(m));
    Object.assign(e, patch, { seen: true, updatedAt: Date.now() });
    if ('rating' in patch) delete e.stars;
  }
  savePeople();
  document.querySelectorAll(`.pf-seen[data-jkey="${key}"]`).forEach((sec) => sec.redraw?.());
}

// ── Bouton et menu « Qui regarde ? »

function renderWhoBtn() {
  const btn = $('#who-btn');
  const others = watcherIds().map((id) => state.people[id]);
  const label = others.length ? `Vous regardez : toi et ${listFr(others.map((p) => p.name))}` : 'Qui regarde ?';
  btn.classList.toggle('group', others.length > 0);
  btn.title = label;
  btn.setAttribute('aria-label', label);
  btn.innerHTML = others.length ? `<span class="pf-stack">${others.slice(0, 3).map((p) => avatar(p, 'sm')).join('')}</span>` : icon('person');
}

function renderWhoPop() {
  const pop = $('#who-pop');
  const list = peopleList();
  const on = new Set(watcherIds());
  pop.innerHTML = `<div class="pop-head"><h2>Qui regarde ?</h2></div>
    <p class="pop-note">${list.length ? "Les suggestions mélangent vos goûts et écartent ce que l'un de vous a déjà vu." : 'Crée un profil pour ta copine, ton coloc, tes enfants… : leurs goûts s’ajoutent aux tiens pour choisir ensemble.'}</p>
    <ul class="who-list">
      <li class="who-row">${avatar(meMember())}<span class="who-text"><b>Moi</b><small>${plural(Object.keys(state.library).length, 'titre')}</small></span>${icon('check', 'who-check')}</li>
      ${list.map((p) => `<li><label class="who-row">${avatar(p)}<span class="who-text"><b>${esc(p.name)}</b><small>${esc(personSummary(p))}</small></span>
        <input type="checkbox" class="switch" data-pid="${p.id}" aria-label="${esc(p.name)} regarde aussi" ${on.has(p.id) ? 'checked' : ''}></label></li>`).join('')}
    </ul>
    <div class="pop-foot"><button type="button" class="btn small block who-manage">${list.length ? 'Gérer les profils' : `${icon('plus')}Créer un profil`}</button></div>`;
  pop.querySelectorAll('[data-pid]').forEach((cb) => {
    cb.onchange = () => setWatchers([...pop.querySelectorAll('[data-pid]:checked')].map((x) => x.dataset.pid));
  });
  pop.querySelector('.who-manage').onclick = () => openPeople();
}

function openWho() {
  const pop = $('#who-pop');
  closeAlerts();
  renderWhoPop();
  pop.hidden = false;
  $('#who-btn').setAttribute('aria-expanded', 'true');
  (pop.querySelector('input, button') || pop).focus();
}
function closeWho() {
  const pop = $('#who-pop');
  if (pop.hidden) return;
  pop.hidden = true;
  $('#who-btn').setAttribute('aria-expanded', 'false');
}

function bindWho() {
  const btn = $('#who-btn');
  btn.onclick = (e) => {
    e.stopPropagation();
    if ($('#who-pop').hidden) openWho();
    else closeWho();
  };
  document.addEventListener('click', (e) => {
    if (!$('#who-pop').hidden && !e.target.closest('#who-pop, #who-btn')) closeWho();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('#who-pop').hidden) { closeWho(); btn.focus(); }
  });
  renderWhoBtn();
}

// ── Dialogue « Profils » : liste, fiche d'un proche, calibrage

let peopleView = { id: null, mode: 'list' }; // mode : list | person | deck

function openPeople(id = null, mode = id ? 'person' : 'list') {
  closeWho();
  peopleView = { id, mode };
  drawPeople();
  const dlg = $('#people');
  if (!dlg.open) dlg.showModal();
}

function drawPeople() {
  const p = peopleView.id && state.people[peopleView.id];
  if (p && peopleView.mode === 'deck') return drawDeck(p);
  if (p) return drawPerson(p);
  peopleView = { id: null, mode: 'list' };
  drawPeopleList();
}

function drawPeopleList() {
  const body = $('#people-body');
  const list = peopleList();
  body.innerHTML = `<header class="sheet-head"><h2>Profils</h2><p>Les goûts de tes proches, pour choisir à plusieurs. Tout reste sur cet ordinateur.</p></header>
    <ul class="pf-list"><li><button type="button" class="pf-row pf-me">${avatar(meMember(), 'big')}
      <span class="who-text"><b>Moi</b><small>${plural(Object.keys(state.library).length, 'titre')} · importer Letterboxd, IMDb, Trakt</small></span>${icon('chevron-right', 'pf-go')}</button></li>
      ${list.map((p) => `<li><button type="button" class="pf-row" data-pid="${p.id}">${avatar(p, 'big')}
      <span class="who-text"><b>${esc(p.name)}</b><small>${esc(personSummary(p))}</small></span>${icon('chevron-right', 'pf-go')}</button></li>`).join('')}</ul>
    <form class="pf-new">
      <label class="field">${icon('plus')}<input class="pf-name-input" type="text" maxlength="30" placeholder="${list.length ? 'Nouveau profil' : 'Prénom, ex. Léa'}" aria-label="Prénom du nouveau profil" required></label>
      <button type="submit" class="btn primary">Créer</button>
    </form>
    <p class="note">Ensuite : importe son historique Letterboxd, IMDb ou Trakt, ou calibre ses goûts en deux minutes.</p>`;
  body.querySelectorAll('.pf-row[data-pid]').forEach((b) => { b.onclick = () => openPeople(b.dataset.pid); });
  // Mon profil, c'est ma bibliothèque : son import est celui des Réglages.
  body.querySelector('.pf-me').onclick = () => { $('#people').close(); openSettings('import'); };
  body.querySelector('.pf-new').onsubmit = (e) => {
    e.preventDefault();
    const name = body.querySelector('.pf-name-input').value.trim().slice(0, 30);
    if (!name) return;
    const used = new Set(list.map((p) => p.color));
    const color = PEOPLE_COLORS.find((c) => !used.has(c)) || PEOPLE_COLORS[list.length % PEOPLE_COLORS.length];
    const id = newListId();
    state.people[id] = { id, name, color, createdAt: Date.now(), library: {} };
    savePeople();
    renderWhoBtn();
    openPeople(id);
  };
}

function personStats(p) {
  const entries = Object.values(p.library || {});
  const c = compatibility(state.library, p.library);
  return [plural(entries.length, 'film vu', 'films vus'), plural(entries.filter((e) => weightOf(e)).length, 'avis', 'avis'),
    c ? `compatibilité ${c.pct} %${c.common ? ` (${plural(c.common, 'film')} en commun)` : ''}` : ''].filter(Boolean).join(' · ');
}

function personFilmRow(p, key, e) {
  const w = weightOf(e);
  const sub = [year(e.release_date), e.media === 'tv' ? 'Série' : '', e.stars ? starsText(e.stars) : ''].filter(Boolean).join(' · ');
  const btn = (r, ic, label, on) => `<button type="button" data-r="${r}" class="${on ? 'on' : ''}" aria-pressed="${on}" title="${label}" aria-label="${label}">${icon(ic)}</button>`;
  return `<li class="pf-film" data-key="${esc(key)}">
    ${e.poster_path ? `<img src="${img(e.poster_path, 'w92')}" alt="" loading="lazy">` : '<span class="ph"></span>'}
    <span class="who-text"><b>${esc(e.title || '')}</b><small>${esc(sub)}</small></span>
    <span class="rate-btns">${btn('up', 'thumb-up', `${esc(p.name)} a aimé`, w > 0)}${btn('down', 'thumb-down', `${esc(p.name)} n'a pas aimé`, w < 0)}
      <button type="button" data-r="rm" title="Retirer" aria-label="Retirer ${esc(e.title || '')}">${icon('close')}</button></span></li>`;
}

function drawPerson(p) {
  const body = $('#people-body');
  const lib = (p.library ||= {});
  const entries = Object.entries(lib).sort((a, b) => (b[1].updatedAt || b[1].seenAt || 0) - (a[1].updatedAt || a[1].seenAt || 0));
  body.innerHTML = `<button type="button" class="link pf-back">${icon('chevron-left')}Profils</button>
    <header class="pf-head">${avatar(p, 'xl')}
      <div class="pf-head-text"><input class="pf-rename" type="text" maxlength="30" value="${esc(p.name)}" aria-label="Prénom"><p class="note pf-stats">${esc(personStats(p))}</p></div>
    </header>
    <div class="pf-actions">
      <button type="button" class="btn primary pf-calib">${icon('shuffle')}Calibrer en 2 minutes</button>
      <label class="btn file">${icon('upload')}<span>Importer Letterboxd, IMDb, Trakt</span><input type="file" accept=".csv,.json,.zip,text/csv,application/json,application/zip" class="sr-only"></label>
    </div>
    <p class="note import-status" role="status"></p>
    <label class="field pf-add">${icon('search')}<input class="pf-add-input" type="search" placeholder="Ajouter un titre vu par ${esc(p.name)}" aria-label="Ajouter un titre vu par ${esc(p.name)}" autocomplete="off"></label>
    ${entries.length ? `<ul class="pf-films">${entries.slice(0, 200).map(([key, e]) => personFilmRow(p, key, e)).join('')}</ul>` : `<p class="empty">Aucun film pour l'instant.</p>`}
    ${entries.length > 200 ? `<p class="note">Et ${plural(entries.length - 200, 'autre titre', 'autres titres')}.</p>` : ''}
    <div class="sheet-foot"><button type="button" class="btn danger block pf-del">Supprimer le profil</button></div>`;
  body.querySelector('.pf-back').onclick = () => openPeople();
  body.querySelector('.pf-calib').onclick = () => startDeck(p);
  const rename = body.querySelector('.pf-rename');
  rename.onchange = () => {
    p.name = rename.value.trim().slice(0, 30) || p.name;
    rename.value = p.name;
    savePeople();
    renderWhoBtn();
  };
  rename.onkeydown = (e) => { if (e.key === 'Enter') rename.blur(); };
  const stats = body.querySelector('.pf-stats');
  const films = body.querySelector('.pf-films');
  if (films) {
    films.onclick = (ev) => {
      const b = ev.target.closest('[data-r]');
      if (!b) return;
      const li = b.closest('.pf-film');
      const e = lib[li.dataset.key];
      if (!e) return;
      if (b.dataset.r === 'rm') { setPersonLib(p.id, e, null); li.remove(); }
      else {
        setPersonLib(p.id, e, { rating: b.getAttribute('aria-pressed') === 'true' ? null : b.dataset.r });
        li.outerHTML = personFilmRow(p, li.dataset.key, lib[li.dataset.key]);
      }
      stats.textContent = personStats(p);
    };
  }
  autocomplete(body.querySelector('.pf-add-input'), {
    search: (q) => getJson(`/api/suggest?${new URLSearchParams({ q, limit: 8 })}`)
      .then((d) => (d.items || []).filter((r) => r.media_type !== 'person').map((r) => norm(r))),
    render: (r) => `${r.poster_path ? `<img class="ac-img" src="${img(r.poster_path, 'w92')}" alt="">` : `<span class="ac-img">${icon('film')}</span>`}
      <span><b>${esc(r.title)}</b><small>${kindLabel(r.media)}${r.release_date ? ` · ${year(r.release_date)}` : ''}${lib[keyOf(r)] ? ' · déjà dans la liste' : ''}</small></span>`,
    pick: (r) => {
      setPersonLib(p.id, r, {});
      drawPerson(p);
      $('#people-body .pf-add-input').focus();
    },
  });
  bindPersonImport(body, p);
  const del = body.querySelector('.pf-del');
  del.onclick = () => {
    if (!del.dataset.confirm) {
      del.dataset.confirm = '1';
      del.textContent = `Supprimer ${p.name} et ses ${plural(entries.length, 'film')} ?`;
      setTimeout(() => { if (del.isConnected) { delete del.dataset.confirm; del.textContent = 'Supprimer le profil'; } }, 4000);
      return;
    }
    delete state.people[p.id];
    savePeople();
    setWatchers(watcherIds());
    openPeople();
  };
}

// Import dans un profil : vus et notes (étoiles gardées) ; un avis déjà donné l'emporte.
function bindPersonImport(body, p) {
  const input = body.querySelector('.pf-actions input[type=file]');
  const status = body.querySelector('.import-status');
  input.onchange = async () => {
    const file = input.files[0];
    if (!file) return;
    status.textContent = 'Lecture du fichier…';
    try {
      const { parseImport } = await import('./importers.js');
      const { source, items } = await parseImport(file);
      const useful = items.filter((it) => it.seen || it.rating || it.stars);
      if (!useful.length) throw new Error('Aucun titre vu ou noté dans ce fichier.');
      const lib = (p.library ||= {});
      let done = 0;
      let added = 0;
      const missed = [];
      await mapLimit(useful, 6, async (it) => {
        const m = await resolveImport(it);
        done++;
        if (done % 5 === 0 || done === useful.length) status.textContent = `${source} : ${done} / ${useful.length}`;
        if (!m) { missed.push(it.title); return; }
        const key = keyOf(m);
        const prev = lib[key];
        if (!prev) added++;
        lib[key] = { ...personEntry(m), ...prev, seen: true, rating: prev?.rating ?? it.rating ?? null,
          stars: it.stars ?? prev?.stars ?? null, seenAt: prev?.seenAt || it.watchedAt || Date.now() };
      });
      savePeople();
      if (peopleView.id !== p.id || peopleView.mode !== 'person') return;
      drawPerson(p);
      const found = useful.length - missed.length;
      $('#people-body .import-status').textContent = `${source} : ${plural(found, 'titre reconnu', 'titres reconnus')} sur ${useful.length}, ${plural(added, 'nouveau', 'nouveaux')} pour ${p.name}.`
        + (missed.length ? ` Introuvables : ${missed.slice(0, 5).join(', ')}${missed.length > 5 ? '…' : ''}` : '');
    } catch (err) {
      status.textContent = err.message;
    } finally {
      input.value = '';
    }
  };
}

// Calibrage : une pioche de films très connus et variés, J'aime / Pas aimé / Pas vu.
const CALIBRATION = [597, 680, 194, 157336, 313369, 348, 77338, 155, 11036, 496243, 671, 807, 9421, 129, 238, 114, 603, 120467, 493922, 13,
  76341, 350, 406, 862, 550, 531428, 105, 694, 11631, 244786, 15152, 120, 38, 419430, 508, 64690, 8587, 843, 346698, 274, 438631, 8265, 37165, 475557, 101];
const deckFilms = new Map(); // id → Promise<film | null>
const deckFilm = (id) => {
  if (!deckFilms.has(id)) deckFilms.set(id, tmdb(`movie/${id}`).then((d) => norm(d, 'movie')).catch(() => null));
  return deckFilms.get(id);
};
let deck = null; // { pid, queue, done, votes, total, busy }

function startDeck(p) {
  const queue = CALIBRATION.filter((id) => !p.library?.[`movie:${id}`]);
  deck = { pid: p.id, queue, done: 0, votes: 0, total: queue.length, busy: false };
  peopleView = { id: p.id, mode: 'deck' };
  drawDeck(p);
}

function leaveDeck(p) {
  deck = null;
  openPeople(p.id);
}

async function drawDeck(p) {
  const body = $('#people-body');
  const d = deck;
  if (!d || d.pid !== p.id) return startDeck(p);
  const id = d.queue[0];
  if (id === undefined) {
    body.innerHTML = `<header class="sheet-head"><h2>Calibrage terminé</h2>
      <p>${d.votes ? `${plural(d.votes, 'avis', 'avis')} pour ${esc(p.name)}. Pour toi en tient compte quand vous regardez ensemble.` : 'Aucun avis donné cette fois.'}</p></header>
      <div class="sheet-foot"><button type="button" class="btn primary block pf-done">Revenir au profil</button></div>`;
    body.querySelector('.pf-done').onclick = () => leaveDeck(p);
    return;
  }
  d.queue.slice(1, 3).forEach(deckFilm);
  if (!body.querySelector('.deck')) body.innerHTML = '<div class="deck"><div class="sk deck-sk"></div></div>';
  const m = await deckFilm(id);
  if (deck !== d || peopleView.mode !== 'deck' || d.queue[0] !== id || !$('#people').open) return;
  if (!m) { d.queue.shift(); d.total--; return drawDeck(p); }
  body.innerHTML = `<button type="button" class="link pf-back">${icon('chevron-left')}${esc(p.name)}</button>
    <div class="swipe deck" aria-live="polite">
      <p class="swipe-progress">${d.done + 1} / ${d.total} · ${plural(d.votes, 'avis', 'avis')}</p>
      <article class="swipe-card" tabindex="0" aria-label="${esc(m.title)}">
        <div class="swipe-poster">${m.poster_path ? `<img src="${img(m.poster_path, 'w500')}" alt="" draggable="false">` : `<div class="noposter"><span>${esc(m.title)}</span></div>`}
          <span class="swipe-stamp like">J'aime</span><span class="swipe-stamp pass">Pas aimé</span></div>
        <div class="swipe-text"><h2>${esc(m.title)}</h2><p class="sub">${esc([year(m.release_date), ...(m.genres || []).slice(0, 2).map((g) => g.name)].filter(Boolean).join(' · '))}</p></div>
      </article>
      <div class="deck-btns">
        <button type="button" class="btn" data-v="down" title="Pas aimé (flèche gauche)">${icon('thumb-down')}Pas aimé</button>
        <button type="button" class="btn" data-v="skip" title="Pas vu (flèche bas)">Pas vu</button>
        <button type="button" class="btn primary" data-v="up" title="J'aime (flèche droite)">${icon('thumb-up')}J'aime</button>
      </div>
      <p class="note swipe-help">Glisse la carte, ou utilise les flèches ← ↓ →.</p>
    </div>
    <div class="sheet-foot"><button type="button" class="btn block pf-done">Terminer</button></div>`;
  const cardEl = body.querySelector('.swipe-card');
  const vote = (v) => {
    if (d.busy) return;
    d.busy = true;
    cardEl.classList.add('gone');
    cardEl.dataset.lean = v === 'up' ? 'like' : v === 'down' ? 'pass' : '';
    cardEl.style.transform = v === 'skip' ? 'translateY(48px) scale(0.96)' : `translateX(${v === 'up' ? 120 : -120}%) rotate(${v === 'up' ? 12 : -12}deg)`;
    if (v !== 'skip') { setPersonLib(p.id, m, { rating: v }); d.votes++; }
    announce(`${m.title} : ${v === 'up' ? "j'aime" : v === 'down' ? 'pas aimé' : 'pas vu'}`);
    d.queue.shift();
    d.done++;
    setTimeout(() => { d.busy = false; if (deck === d && peopleView.mode === 'deck') drawDeck(p); }, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 220);
  };
  body.querySelectorAll('.deck-btns [data-v]').forEach((b) => { b.onclick = () => vote(b.dataset.v); });
  body.querySelector('.pf-back').onclick = () => leaveDeck(p);
  body.querySelector('.pf-done').onclick = () => leaveDeck(p);
  bindSwipe(cardEl, (like) => vote(like ? 'up' : 'down'));
}

// ← ↓ → dans la pioche de calibrage.
document.addEventListener('keydown', (e) => {
  if (!$('#people')?.open || peopleView.mode !== 'deck') return;
  const v = { ArrowLeft: 'down', ArrowDown: 'skip', ArrowRight: 'up' }[e.key];
  if (!v) return;
  const el = document.activeElement;
  if (el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable)) return;
  const btn = $(`#people-body .deck-btns [data-v="${v}"]`);
  if (!btn) return;
  e.preventDefault();
  e.stopPropagation();
  btn.click();
}, true);

// ── Fiche d'un titre : « Tes proches » (Léa l'a vu, a aimé…)

function fillPeopleSeen(sec, m) {
  if (!sec) return;
  const key = keyOf(m);
  const draw = () => {
    const list = peopleList();
    sec.hidden = !list.length;
    if (!list.length) { sec.innerHTML = ''; return; }
    const btn = (r, ic, label, on) => `<button type="button" data-r="${r}" class="${on ? 'on' : ''}" aria-pressed="${on}" title="${label}" aria-label="${label}">${icon(ic)}</button>`;
    sec.innerHTML = `<h3 class="section-title">Tes proches</h3><div class="pf-chips">${list.map((p) => {
      const e = p.library?.[key];
      const w = weightOf(e);
      const st = !e ? 'Pas vu' : e.stars && !e.rating ? starsText(e.stars) : w > 0 ? 'A aimé' : w < 0 ? "N'a pas aimé" : 'A vu';
      const name = esc(p.name);
      return `<div class="pf-chip" data-pid="${p.id}">${avatar(p)}<span class="who-text"><b>${name}</b><small>${esc(st)}</small></span>
        <span class="rate-btns">${btn('seen', 'check', `${name} l'a vu`, !!e)}${btn('up', 'thumb-up', `${name} a aimé`, w > 0)}${btn('down', 'thumb-down', `${name} n'a pas aimé`, w < 0)}</span></div>`;
    }).join('')}</div>`;
  };
  sec.redraw = draw;
  sec.onclick = (ev) => {
    const b = ev.target.closest('[data-r]');
    if (!b) return;
    const pid = b.closest('[data-pid]').dataset.pid;
    const e = state.people[pid]?.library?.[key];
    const w = weightOf(e);
    const r = b.dataset.r;
    if (r === 'seen') setPersonLib(pid, m, e ? null : {});
    else setPersonLib(pid, m, { rating: (r === 'up' && w > 0) || (r === 'down' && w < 0) ? null : r });
  };
  draw();
}

// ── Retour d'une plateforme : « Tu as regardé X ? »
// Clic sur « Ouvrir le site » (ou « Regarder sur… ») : titre, service et heure notés dans ce navigateur. Au retour après
// 20 min passées ailleurs (onglet, appli Netflix sur mobile…) ou au prochain lancement, une carte demande la note,
// l'épisode vu (séries), « Je reprendrai » (→ En cours) ou « Pas regardé ».
const PENDING_KEY = 'films.watchOut';
let ficheMovie = null; // titre de la fiche ouverte : ses liens « watch » s'y rapportent
const watchRefs = new Map(); // autres boutons « Regarder sur… » : data-wk → titre
const watchRef = (m) => { watchRefs.set(keyOf(m), m); return keyOf(m); };
const readPending = () => { try { return JSON.parse(localStorage.getItem(PENDING_KEY)) || null; } catch { return null; } };
const writePending = (p) => {
  try { if (p) localStorage.setItem(PENDING_KEY, JSON.stringify(p)); else localStorage.removeItem(PENDING_KEY); } catch { /* stockage bloqué */ }
};

function noteWatchOut(m, provider) {
  const { media = 'movie', id, title, poster_path, release_date, runtime } = m;
  const genre_ids = m.genre_ids || (m.genres || []).map((g) => g.id);
  writePending({ key: keyOf(m), movie: { media, id, title, poster_path, release_date, genre_ids, runtime }, provider, at: Date.now(), away: 0 });
}
// Clic gauche, Cmd-clic ou clic molette. Un lien lu dans l'appli (data-play) ne compte que s'il ouvre le site.
const onWatchClick = (ev) => {
  const a = ev.target.closest?.('a[target="watch"], a[data-wk]');
  if (!a || (a.dataset.play && ev.type === 'click' && !ev.metaKey && !ev.ctrlKey)) return;
  const m = a.dataset.wk ? watchRefs.get(a.dataset.wk) : a.closest('#modal') ? ficheMovie : null;
  const provider = a.dataset.prov || a.querySelector('.row-text b')?.textContent; // « Toutes les offres » : pas un service
  if (m && provider) noteWatchOut(m, provider);
};
document.addEventListener('click', onWatchClick);
document.addEventListener('auxclick', onWatchClick);

// Temps passé hors de l'appli depuis le clic. Le focus dans un lecteur intégré (iframe) ne compte pas comme une sortie.
let awaySince = document.hidden ? Date.now() : 0;
let appReady = false;
const leaveApp = () => { if (!awaySince) awaySince = Date.now(); };
function backToApp() {
  if (!awaySince) return;
  const p = readPending();
  if (p) { p.away = (p.away || 0) + Math.max(0, Date.now() - Math.max(awaySince, p.at)); writePending(p); }
  awaySince = 0;
  checkReturn();
  syncWatchlog();
}
document.addEventListener('visibilitychange', () => (document.hidden ? leaveApp() : backToApp()));
window.addEventListener('blur', () => setTimeout(() => { if (!document.hasFocus() && document.activeElement?.tagName !== 'IFRAME') leaveApp(); }));
window.addEventListener('focus', backToApp);
window.addEventListener('pageshow', (e) => { if (e.persisted) checkReturn({ loaded: true }); });

function checkReturn({ loaded = false } = {}) {
  if (!appReady) return;
  const p = readPending();
  if (!p) return;
  const now = Date.now();
  if (isStale(p, now)) { writePending(null); return; }
  // Déjà noté entre-temps (fiche, autre appareil) : rien à demander pour un film.
  const e = state.library[p.key];
  if (p.movie.media !== 'tv' && e?.seen && (e.seenAt || 0) >= p.at) { writePending(null); return; }
  if (!isDue(p, now, { loaded }) || document.querySelector('.back-card')) return;
  showReturn(p);
}

function showReturn(p) {
  const m = p.movie;
  const tv = m.media === 'tv';
  const el = document.createElement('div');
  el.className = 'toast back-card';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', `Tu as regardé ${m.title} ?`);
  el.innerHTML = `<div class="back-head">
      ${m.poster_path ? `<img class="back-poster" src="${img(m.poster_path, 'w92')}" alt="">` : ''}
      <div class="back-text"><p class="back-q">Tu as regardé ${esc(m.title)} ?</p>
        <p class="back-sub">Ouvert${p.provider ? ` sur ${esc(p.provider)}` : ''} ${whenText(p.at)}</p></div>
      <button type="button" class="icon-btn back-x" aria-label="Fermer">${icon('close')}</button></div>
    <div class="back-body"></div>`;
  const body = el.querySelector('.back-body');
  const close = () => { writePending(null); el.classList.add('out'); setTimeout(() => el.remove(), 250); };
  const done = (msg) => {
    writePending(null);
    if (!msg) { close(); return; }
    announce(msg);
    body.innerHTML = `<p class="back-done">${icon('check')}${esc(msg)}</p>`;
    setTimeout(close, 1800);
  };
  el.querySelector('.back-x').onclick = close;
  const later = () => {
    setLib(m, { paused: Date.now() });
    signal(m, 'opens');
    done('Rangé dans « En cours ».');
  };
  const rateRow = (label) => `<div class="rate-row"><span class="rate-label">${label}</span>${raterHtml(p.key)}</div>`;
  const bindRate = (after) => bindRater(body.querySelector('.rater'), m, (v) => { if (v) after(v); });

  if (!tv) {
    body.innerHTML = `${rateRow('Ta note')}
      <div class="back-acts"><button type="button" class="btn small" data-b="seen">${icon('check')}Vu</button>
        <button type="button" class="btn small" data-b="later">Je reprendrai</button>
        <button type="button" class="link back-no" data-b="no">Pas regardé</button></div>`;
    bindRate((v) => done(`Noté ${starsText(v)}.`));
    body.querySelector('[data-b="seen"]').onclick = () => {
      const was = !!state.library[p.key]?.seen;
      setLib(m, { seen: true });
      if (!was) seenTogether(m);
      done('Ajouté à « Déjà vus ».');
    };
    body.querySelector('[data-b="later"]').onclick = later;
    body.querySelector('[data-b="no"]').onclick = () => done();
  } else {
    // Série : l'épisode suivant le dernier coché, puis le suivant… ; à jour → note de la série.
    let show = null;
    let msg = '';
    let idle = 0;
    const drawTv = () => {
      const e = state.library[p.key] || {};
      const next = show ? nextEpisode(e.progress, show.seasons, show.last_episode_to_air) : null;
      const ep = next && next !== 'done' ? next : null;
      body.innerHTML = `${msg ? `<p class="back-done">${icon('check')}${esc(msg)}</p>` : ''}
        ${!ep && show ? rateRow('Ta note de la série') : ''}
        <div class="back-acts">
          ${ep ? `<button type="button" class="btn small" data-b="ep">${icon('check')}Vu ${epCode(ep.s, ep.e)}${msg ? ' aussi' : ''}</button>` : ''}
          ${show ? `<button type="button" class="btn small" data-b="other">Autre épisode</button>` : ''}
          ${msg ? '' : `<button type="button" class="btn small" data-b="later">Je reprendrai</button>
          <button type="button" class="link back-no" data-b="no">Pas regardé</button>`}</div>`;
      if (!ep && show) bindRate((v) => done(`Noté ${starsText(v)}.`));
      const b = (k) => body.querySelector(`[data-b="${k}"]`);
      if (b('ep')) b('ep').onclick = () => tick(ep);
      if (b('other')) b('other').onclick = () => { writePending(null); el.remove(); openTitle('tv', m.id); };
      if (b('later')) b('later').onclick = later;
      if (b('no')) b('no').onclick = () => done();
    };
    const tick = (ep) => {
      writePending(null);
      const e = state.library[p.key] || {};
      const wasSeen = !!e.seen;
      const progress = tickEpisode(e.progress, ep.s, ep.e);
      setLib(m, { progress });
      const entry = state.library[p.key];
      const after = nextEpisode(progress, show.seasons, show.last_episode_to_air);
      if (entry) { entry.resume = after && after !== 'done' ? epCode(after.s, after.e) : null; delete entry.paused; saveLibrary(); }
      msg = `${epCode(ep.s, ep.e)} coché.`;
      if (allAired(progress, show.seasons, show.last_episode_to_air) && ['Ended', 'Canceled'].includes(show.status) && !wasSeen) {
        setLib(m, { seen: true });
        msg = 'Série terminée, marquée comme vue.';
      }
      announce(msg);
      drawTv();
      clearTimeout(idle);
      idle = setTimeout(close, 12000);
    };
    drawTv();
    tmdb(`tv/${m.id}`).then((d) => { show = d; if (el.isConnected) drawTv(); }).catch(() => {});
  }
  toastHost().append(el);
}

// ── Extension Chrome (dossier extension/) : lectures suivies sur les plateformes, gardées par le serveur dans
// data/watchlog.json. L'appli en tire l'historique, coche les épisodes finis, range les lectures interrompues dans
// « En cours » (avec la position) et demande la note d'un film fini.
const SERVICE_NAMES = {
  netflix: 'Netflix', prime: 'Prime Video', disney: 'Disney+', canal: 'Canal+', max: 'HBO Max', apple: 'Apple TV+',
  paramount: 'Paramount+', francetv: 'france.tv', arte: 'ARTE', tf1: 'TF1+', m6: 'M6+', crunchyroll: 'Crunchyroll',
};
// Identifiants TMDB des plateformes, pour le champ « Où » du journal.
const SERVICE_IDS = { netflix: 8, prime: 119, disney: 337, canal: 381, max: 1899, apple: 350, paramount: 531, crunchyroll: 283 };
const IDLE_PAUSE = 15 * 60e3; // lecture arrêtée depuis 15 min sans être finie : « À reprendre »
const PAUSE_MIN = 0.03; // en dessous de 3 %, c'était un aperçu
let watchSessions = [];
let syncing = false;
const finishQueue = [];

// « 42 min », « 1 h 05 ».
const clockText = (sec) => {
  const m = Math.round(sec / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
};
const sessionMovie = (s) => ({ media: s.media, id: s.tmdbId, title: s.name, poster_path: s.poster_path, release_date: s.release_date, genre_ids: s.genre_ids || [] });
const ackSession = (id, patch) => fetch(`/api/watchlog/${encodeURIComponent(id)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch),
}).catch(() => {});

async function syncWatchlog() {
  if (syncing || !appReady) return;
  syncing = true;
  try {
    const r = await fetch('/api/watchlog');
    if (!r.ok) return; // serveur lancé avant la mise à jour
    watchSessions = (await r.json()).sessions || [];
    // L'extension a vu la lecture ouverte depuis l'appli : pas de question au retour, le suivi s'en charge.
    const p = readPending();
    if (p && watchSessions.some((s) => s.key === p.key && s.startedAt >= p.at)) writePending(null);
    const now = Date.now();
    if (currentView === 'home') suggestService($('#home-body'));
    await applyLate(watchSessions.filter((s) => s.late && s.key && !s.applied));
    for (const s of [...watchSessions].reverse()) { // de la plus ancienne à la plus récente
      if (!s.key || s.late || s.applied === 'done') continue;
      if (s.done) await applyFinished(s);
      else if (!s.applied && now - s.updatedAt > IDLE_PAUSE && s.maxPosition / s.duration >= PAUSE_MIN) applyPaused(s);
    }
    nextFinish();
    renderResume();
    if (currentView === 'list' && listTab === 'history') renderList({ still: true });
  } catch { /* serveur injoignable : on réessaiera */ } finally { syncing = false; }
}

// Lectures passées dont l'épisode vient d'être retrouvé (Netflix n'affiche que « E5 ») : cochées d'un coup, sans carte
// ni message par épisode, puis un seul résumé. Un film coché à tort à la place de la série est décoché.
async function applyLate(list) {
  if (!list.length) return;
  const names = [];
  const gaps = [];
  let ticked = 0;
  for (const wrong of new Set(list.map((s) => s.was).filter(Boolean))) {
    const e = state.library[wrong];
    // Seulement si le suivi l'a coché lui-même : date de la lecture, aucune note.
    if (!e || e.stars || e.rating) continue;
    if (e.seen && !list.some((s) => s.was === wrong && Math.abs(s.updatedAt - (e.seenAt || 0)) < 1000)) continue;
    delete e.paused;
    delete e.pos;
    setLib({ ...e, media: wrong.split(':')[0] }, { seen: false });
  }
  for (const key of new Set(list.map((s) => s.key))) {
    const mine = list.filter((s) => s.key === key && s.season && s.episode).sort((a, b) => a.updatedAt - b.updatedAt);
    if (!mine.length) continue;
    const show = await tmdb(`tv/${mine[0].tmdbId}`).catch(() => null);
    if (!show) continue; // au prochain passage
    const m = sessionMovie(mine[0]);
    const before = state.library[key]?.progress || {};
    const done = mine.filter((s) => s.done);
    const progress = done.reduce((p, s) => tickEpisode(p, s.season, s.episode), before);
    const count = (p) => Object.values(p).reduce((n, l) => n + l.length, 0);
    const added = count(progress) - count(before);
    const last = mine.at(-1);
    const seen = (progress[last.season] || []).includes(last.episode);
    const patch = { progress };
    if (!seen && last.maxPosition / last.duration >= PAUSE_MIN) {
      Object.assign(patch, { resume: epCode(last.season, last.episode), paused: last.updatedAt, pos: Math.round(last.position) });
    }
    setLib(m, patch);
    const entry = state.library[key];
    if (entry && seen) {
      const after = nextEpisode(progress, show.seasons, show.last_episode_to_air);
      entry.resume = after && after !== 'done' ? epCode(after.s, after.e) : null;
      delete entry.paused;
      delete entry.pos;
      saveLibrary();
    }
    if (done.length) {
      const top = done.at(-1);
      const gap = gapBefore(progress, show.seasons, top.season, top.episode);
      if (gap) gaps.push({ m, key, show, top, gap });
      state.settings.gapAsked = { ...(state.settings.gapAsked || {}), [key]: Date.now() };
      saveSettings();
    }
    if (added) { ticked += added; names.push(last.name); }
    for (const s of mine) await ackSession(s.id, { applied: s.done ? 'done' : 'paused' });
  }
  if (!ticked) return;
  const total = gaps.reduce((n, g) => n + g.gap, 0);
  toast(`${plural(ticked, 'épisode retrouvé', 'épisodes retrouvés')} dans ton historique : ${names.join(', ')}.${total ? ` ${plural(total, 'épisode précédent non coché', 'épisodes précédents non cochés')}.` : ''}`, total ? {
    label: 'Tout cocher',
    run: () => {
      for (const g of gaps) {
        const cur = state.library[g.key];
        if (cur) setLib(g.m, { progress: fillBefore(cur.progress, g.show.seasons, g.top.season, g.top.episode) });
      }
      toast(`${plural(total, 'épisode coché', 'épisodes cochés')}.`);
    },
  } : undefined);
}

// Lecture interrompue → « En cours » : « Reprendre S1E3 » ou « Reprendre à 42 min ».
function applyPaused(s) {
  const m = sessionMovie(s);
  const e = state.library[s.key];
  if (s.media === 'movie' && e?.seen) { ackSession(s.id, { applied: 'paused' }); return; } // revisionnage
  const patch = { paused: s.updatedAt, pos: Math.round(s.position) };
  if (s.media === 'tv' && s.season && s.episode) patch.resume = epCode(s.season, s.episode);
  setLib(m, patch);
  ackSession(s.id, { applied: 'paused' });
}

async function applyFinished(s) {
  const m = sessionMovie(s);
  const e = state.library[s.key] || {};
  const where = SERVICE_IDS[s.service] ? String(SERVICE_IDS[s.service]) : undefined;
  if (s.media === 'tv') {
    if (!s.season || !s.episode) { ackSession(s.id, { applied: 'done' }); return; }
    const show = await tmdb(`tv/${s.tmdbId}`).catch(() => null);
    if (!show) return; // TMDB injoignable : au prochain passage
    const progress = tickEpisode(e.progress, s.season, s.episode);
    const wasSeen = !!e.seen;
    setLib(m, { progress });
    const entry = state.library[s.key];
    const after = nextEpisode(progress, show.seasons, show.last_episode_to_air);
    if (entry) { entry.resume = after && after !== 'done' ? epCode(after.s, after.e) : null; delete entry.paused; delete entry.pos; saveLibrary(); }
    if (allAired(progress, show.seasons, show.last_episode_to_air) && ['Ended', 'Canceled'].includes(show.status) && !wasSeen) {
      setLib(m, { seen: true, where });
      finishQueue.push({ m, s, tv: true });
    } else {
      // Série prise en route : proposer de cocher ce qui précède, une fois par série.
      const gap = gapBefore(progress, show.seasons, s.season, s.episode);
      const asked = state.settings.gapAsked || {};
      if (gap && !asked[s.key]) {
        state.settings.gapAsked = { ...asked, [s.key]: Date.now() };
        saveSettings();
        toast(`${epCode(s.season, s.episode)} de ${s.name} coché. ${plural(gap, 'épisode précédent non coché', 'épisodes précédents non cochés')}.`, {
          label: 'Tout cocher',
          run: () => {
            const cur = state.library[s.key];
            if (!cur) return;
            setLib(m, { progress: fillBefore(cur.progress, show.seasons, s.season, s.episode) });
            toast(`${plural(gap, 'épisode coché', 'épisodes cochés')} avant ${epCode(s.season, s.episode)}.`);
          },
        });
      } else toast(`${epCode(s.season, s.episode)} de ${s.name} coché.`);
    }
  } else if (!e.seen || (e.seenAt || 0) < s.startedAt - 864e5 * 30) {
    // Film fini : vu, avec la date et le service ; la note suit. Revu plus d'un mois après : nouvelle date.
    setLib(m, { seen: true, where });
    const entry = state.library[s.key];
    if (entry) { entry.seenAt = s.updatedAt; delete entry.pos; saveLibrary(); }
    if (!entry?.stars) finishQueue.push({ m, s });
  }
  ackSession(s.id, { applied: 'done' });
}

// « Tu as fini X, ta note ? » — une carte à la fois.
function nextFinish() {
  if (!finishQueue.length || document.querySelector('.back-card') || document.hidden) return;
  showFinished(finishQueue.shift());
}

function showFinished({ m, s, tv = false }) {
  const key = keyOf(m);
  const el = document.createElement('div');
  el.className = 'toast back-card';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', `Tu as fini ${m.title}, ta note ?`);
  el.innerHTML = `<div class="back-head">
      ${m.poster_path ? `<img class="back-poster" src="${img(m.poster_path, 'w92')}" alt="">` : ''}
      <div class="back-text"><p class="back-q">Tu as fini ${esc(m.title)}, ta note ?</p>
        <p class="back-sub">${tv ? 'Série terminée, marquée comme vue' : 'Ajouté à « Déjà vus »'} · ${esc(SERVICE_NAMES[s.service] || '')} ${whenText(s.updatedAt)}</p></div>
      <button type="button" class="icon-btn back-x" aria-label="Fermer">${icon('close')}</button></div>
    <div class="back-body"><div class="rate-row"><span class="rate-label">Ta note</span>${raterHtml(key)}</div>
      ${tv ? '' : '<div class="back-acts"><button type="button" class="link back-no" data-b="undo">Pas vu en entier</button></div>'}</div>`;
  const body = el.querySelector('.back-body');
  const close = () => { el.classList.add('out'); setTimeout(() => { el.remove(); nextFinish(); }, 250); };
  const done = (msg) => {
    announce(msg);
    body.innerHTML = `<p class="back-done">${icon('check')}${esc(msg)}</p>`;
    setTimeout(close, 1800);
  };
  el.querySelector('.back-x').onclick = close;
  bindRater(body.querySelector('.rater'), m, (v) => { if (v) done(`Noté ${starsText(v)}.`); });
  const undo = body.querySelector('[data-b="undo"]');
  if (undo) undo.onclick = () => { setLib(m, { seen: false }); setLib(m, { paused: s.updatedAt, pos: Math.round(s.position) }); done('Rangé dans « En cours ».'); };
  toastHost().append(el);
}

// Onglet « Historique » de Ma liste : lectures suivies par l'extension, par jour.
// Saisie rapide de ce que l'extension ne voit pas (télé, téléphone, cinéma) : un film passe en « Déjà vus »,
// une série ouvre sa fiche pour cocher les épisodes.
function bindQuickLog(root) {
  const input = root.querySelector('.hv-quick-input');
  if (!input) return;
  autocomplete(input, {
    search: (q) => getJson(`/api/suggest?${new URLSearchParams({ q, limit: 8 })}`)
      .then((d) => (d.items || []).filter((r) => r.media_type !== 'person').map((r) => norm(r))),
    render: (r) => `${r.poster_path ? `<img class="ac-img" src="${img(r.poster_path, 'w92')}" alt="">` : `<span class="ac-img">${icon('film')}</span>`}
      <span><b>${esc(r.title)}</b><small>${kindLabel(r.media)}${r.release_date ? ` · ${year(r.release_date)}` : ''}${state.library[keyOf(r)]?.seen ? ' · déjà vu' : ''}</small></span>`,
    pick: (r) => {
      input.value = '';
      if (r.media === 'tv') { openTitle('tv', r.id); return; }
      const was = !!state.library[keyOf(r)]?.seen;
      setLib(r, { seen: true });
      toast(was ? `${r.title} : déjà dans « Déjà vus ».` : `${r.title} ajouté à « Déjà vus ».`, { label: 'Noter', run: () => openTitle('movie', r.id) });
    },
  });
}

async function renderHistory(grid, token) {
  grid.className = 'history-view';
  const r = await fetch('/api/watchlog').catch(() => null);
  if (token !== listToken) return;
  if (r?.ok) watchSessions = (await r.json()).sessions || [];
  const list = mergeSessions(watchSessions); // un épisode repris plusieurs fois = une ligne
  $('#list-count').textContent = list.length ? plural(list.length, 'lecture') : 'Aucune lecture';
  const quick = `<label class="field hv-quick">${icon('plus')}<input class="hv-quick-input" type="search" placeholder="J'ai regardé… (télé, téléphone, cinéma)" aria-label="Noter un titre regardé ailleurs" autocomplete="off" enterkeyhint="search"></label>`;
  if (!list.length) {
    grid.innerHTML = `${quick}<div class="empty history-empty"><p>Les films et épisodes lancés sur Netflix, Prime Video, Disney+, Canal+… s’inscrivent ici tout seuls avec l’extension Chrome du projet.</p>
      <p class="history-how">Dans Chrome : chrome://extensions → Mode développeur → Charger l’extension non empaquetée → dossier « extension » du projet.</p></div>`;
    bindQuickLog(grid);
    return;
  }
  const days = new Map();
  for (const s of list) {
    const d = new Date(s.updatedAt);
    const k = d.toDateString();
    if (!days.has(k)) days.set(k, { d, items: [] });
    days.get(k).items.push(s);
  }
  const today = new Date().toDateString();
  const yesterday = new Date(Date.now() - 864e5).toDateString();
  const asked = new Set(); // « Quelle saison ? » : une seule fois par série
  const askSeason = (s) => !s.season && s.epNo && s.seasons?.length && !asked.has(s.key) && asked.add(s.key);
  grid.innerHTML = quick + [...days.entries()].map(([k, g]) => {
    const label = k === today ? 'Aujourd’hui' : k === yesterday ? 'Hier' : g.d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
    return `<section class="hv-day"><h3>${label[0].toUpperCase()}${label.slice(1)}</h3><ol class="hv-list">${g.items.map((s) => {
      const pct = Math.min(1, (s.done ? s.duration : s.maxPosition) / s.duration);
      const t = new Date(s.updatedAt);
      // Série sans numéro d'épisode reconnu : on le dit, pour ne pas laisser croire à toute la série.
      const ep = s.season && s.episode ? `${epCode(s.season, s.episode)}${s.episodeTitle ? ` · ${s.episodeTitle}` : ''}`
        : s.epNo ? `Épisode ${s.epNo}${s.episodeTitle && !/^(?:É|E)pisode/i.test(s.episodeTitle) ? ` · ${s.episodeTitle}` : ''}`
        : s.media === 'tv' ? `${s.season ? `Saison ${s.season}, ` : ''}épisode non reconnu` : '';
      const status = `${s.done ? 'Fini' : `${clockText(s.maxPosition)} sur ${clockText(s.duration)}`}${s.ids.length > 1 ? ` · en ${s.ids.length} fois` : ''}`;
      const open = s.key ? `data-open-media="${s.media}" data-open-id="${s.tmdbId}"` : '';
      const resume = resumeLink(s);
      return `<li class="hv-item" data-sid="${esc(s.ids.join(' '))}">
        <span class="hv-time">${t.getHours()}h${String(t.getMinutes()).padStart(2, '0')}</span>
        ${s.poster_path ? `<img loading="lazy" src="${img(s.poster_path, 'w92')}" alt="">` : '<span class="jv-ph"></span>'}
        <${s.key ? 'a' : 'span'} class="hv-main" ${s.key ? `href="#${s.media === 'tv' ? 'serie' : 'film'}/${s.tmdbId}"` : ''} ${open}>
          <b>${esc(s.name || s.title)}</b>
          <small>${[esc(SERVICE_NAMES[s.service] || s.service), esc(ep)].filter(Boolean).join('<span class="sep" aria-hidden="true">·</span>')}</small>
          <span class="hv-progress"><span class="hv-bar"><span style="width:${(pct * 100).toFixed(1)}%"></span></span><small>${status}</small></span>
          ${askSeason(s) ? `<span class="hv-season" role="group" aria-label="Quelle saison ?"><small>Quelle saison ?</small>${s.seasons.map((n) => `<button type="button" data-season="${n}" aria-label="Saison ${n}">${n}</button>`).join('')}</span>` : ''}
        </${s.key ? 'a' : 'span'}>
        ${resume ? `<a class="pill hv-resume" href="${esc(resume)}" target="_blank" rel="noopener" title="Reprendre sur ${esc(SERVICE_NAMES[s.service] || s.service)} à ${clockText(s.position)}" aria-label="Reprendre sur ${esc(SERVICE_NAMES[s.service] || s.service)}">${icon('play')}<span>Reprendre</span></a>` : ''}
        <button type="button" class="icon-btn hv-del" aria-label="Retirer de l’historique" title="Retirer">${icon('close')}</button>
      </li>`;
    }).join('')}</ol></section>`;
  }).join('');
  bindQuickLog(grid);
  grid.onclick = async (ev) => {
    const del = ev.target.closest('.hv-del');
    if (del) {
      const li = del.closest('[data-sid]');
      const ids = li.dataset.sid.split(' ');
      for (const id of ids) await ackSession(id, { remove: true });
      watchSessions = watchSessions.filter((s) => !ids.includes(s.id));
      renderList({ still: true });
      return;
    }
    // Saison choisie : vaut pour tous les épisodes de la même saison, le serveur range le reste.
    const pick = ev.target.closest('[data-season]');
    if (pick) {
      ev.preventDefault();
      await ackSession(pick.closest('[data-sid]').dataset.sid.split(' ')[0], { season: Number(pick.dataset.season) });
      await syncWatchlog();
      renderList({ still: true });
      return;
    }
    const a = ev.target.closest('[data-open-id]');
    if (!a || ev.metaKey || ev.ctrlKey) return;
    ev.preventDefault();
    openTitle(a.dataset.openMedia, Number(a.dataset.openId));
  };
}

setInterval(() => { if (!document.hidden) syncWatchlog(); }, 60e3);

// « Reprendre » en tête de l'accueil : ce qui est en pause, avec le lien direct vers la plateforme quand il est connu.
function renderResume() {
  const box = $('#resume-row');
  if (!box) return;
  const items = Object.values(state.library)
    .filter((e) => LIST_FILTERS.watching(e) && (e.resume || e.paused))
    .sort((a, b) => (b.paused || b.updatedAt || 0) - (a.paused || a.updatedAt || 0)).slice(0, 12);
  box.hidden = !items.length;
  if (!items.length) { box.innerHTML = ''; return; }
  box.innerHTML = `<h2>Reprendre</h2><ol class="rs-list">${items.map((e) => {
    const media = e.media || 'movie';
    const key = `${media}:${e.id}`;
    // Dernière lecture inachevée de ce titre : son adresse rouvre l'épisode là où il s'est arrêté.
    const s = watchSessions.find((x) => x.key === key && !x.done && (!e.resume || (x.season && x.episode && epCode(x.season, x.episode) === e.resume)));
    const link = s ? resumeLink(s) : null;
    const role = e.resume ? `${e.resume}${s && link ? ` · à ${clockText(s.position)}` : ''}` : e.pos ? `à ${clockText(e.pos)}` : 'À reprendre';
    const where = s ? SERVICE_NAMES[s.service] || '' : '';
    return `<li class="rs-card">
      <a class="rs-main" href="#${media === 'tv' ? 'serie' : 'film'}/${e.id}" data-open-media="${media}" data-open-id="${e.id}">
        ${e.poster_path ? `<img loading="lazy" src="${img(e.poster_path, 'w92')}" alt="">` : '<span class="jv-ph"></span>'}
        <span class="rs-text"><b>${esc(e.title || e.name || '')}</b><small>${[esc(role), esc(where)].filter(Boolean).join('<span class="sep" aria-hidden="true">·</span>')}</small></span>
      </a>
      ${link ? `<a class="icon-btn rs-play" href="${esc(link)}" target="_blank" rel="noopener" title="Reprendre sur ${esc(where)}" aria-label="Reprendre ${esc(e.title || '')} sur ${esc(where)}">${icon('play')}</a>` : ''}
    </li>`;
  }).join('')}</ol>`;
  box.onclick = (ev) => {
    const a = ev.target.closest('[data-open-id]');
    if (!a || ev.metaKey || ev.ctrlKey) return;
    ev.preventDefault();
    openTitle(a.dataset.openMedia, Number(a.dataset.openId));
  };
}

// ── « Vu ensemble » : marqué vu pendant que d'autres regardent → vu pour eux aussi, et leur avis en un geste.

function seenTogether(movie) {
  const key = keyOf(movie);
  const fresh = watcherIds().map((id) => state.people[id]).filter((p) => !p.library?.[key]);
  if (!fresh.length) return;
  fresh.forEach((p) => setPersonLib(p.id, movie, {}));
  document.querySelector('.ask-toast')?.remove();
  const el = document.createElement('div');
  el.className = 'toast ask-toast';
  el.setAttribute('role', 'status');
  el.innerHTML = `<p>Vu ensemble : ajouté aussi pour ${esc(listFr(fresh.map((p) => p.name)))}.</p>
    ${fresh.slice(0, 3).map((p) => `<div class="ask-row" data-pid="${p.id}"><span>${esc(p.name)} a aimé ?</span>
      <button type="button" class="btn small" data-r="up">${icon('thumb-up')}Oui</button><button type="button" class="btn small" data-r="down">${icon('thumb-down')}Non</button></div>`).join('')}`;
  let timer = setTimeout(() => el.remove(), 9000);
  const later = (ms) => { clearTimeout(timer); timer = setTimeout(() => el.remove(), ms); };
  el.onmouseenter = () => clearTimeout(timer);
  el.onmouseleave = () => later(3000);
  el.onclick = (ev) => {
    const b = ev.target.closest('[data-r]');
    if (!b) return;
    const row = b.closest('.ask-row');
    const p = state.people[row.dataset.pid];
    setPersonLib(row.dataset.pid, movie, { rating: b.dataset.r });
    row.innerHTML = `<span>${esc(p?.name || '')} : ${b.dataset.r === 'up' ? 'a aimé' : "n'a pas aimé"}.</span>`;
    if (!el.querySelector('[data-r]')) later(1500);
  };
  toastHost().append(el);
}

// ── Pour toi à plusieurs : en-tête « Toi et Léa » et « À revoir ensemble »

function renderTogether(members) {
  const box = $('#foryou-together');
  if (members.length < 2) { box.hidden = true; box.innerHTML = ''; return; }
  const others = members.slice(1);
  const compat = others.length === 1 ? compatibility(state.library, others[0].lib) : null;
  const again = rewatch(members, { accept: (e) => !(e.genre_ids || []).some((g) => TV_JUNK.includes(g)) }).slice(0, 12);
  box.hidden = false;
  box.innerHTML = `<div class="together-head"><span class="pf-stack">${members.map((p) => avatar(p, 'big')).join('')}</span>
      <div class="together-text"><h2>${others.length === 1 ? `Toi et ${esc(others[0].name)}` : `Vous ${members.length}`}</h2>
        <p>${compat ? `Compatibilité ${compat.pct} %${compat.common ? ` sur ${plural(compat.common, 'film')} en commun` : ''}` : 'Donnez quelques avis pour mesurer votre compatibilité.'}</p></div>
      <button type="button" class="btn small together-edit">Modifier</button></div>
    ${again.length ? '<h3 class="section-title">À revoir ensemble</h3><div class="together-row"></div><h3 class="section-title">Nouveau pour vous</h3>' : ''}`;
  box.querySelector('.together-edit').onclick = (e) => { e.stopPropagation(); openWho(); };
  const row = box.querySelector('.together-row');
  if (row) again.forEach((r, i) => {
    const el = card({ ...r.entry, _why: rewatchLabel(r, members) }, { eager: i < 6 });
    el.style.setProperty('--i', Math.min(i, 12));
    row.append(el);
  });
}

// ─── Imports (Letterboxd, IMDb, Trakt, Netflix) ──────────────────────────────

// Titre importé → titre TMDB : id TMDB, sinon id IMDb, sinon recherche (avec puis sans l'année).
async function resolveImport(it) {
  try {
    if (it.tmdbId && it.media) return norm(await tmdb(`${it.media}/${it.tmdbId}`), it.media);
    if (it.imdbId) {
      const d = await tmdb(`find/${it.imdbId}`, { external_source: 'imdb_id' });
      const hit = d.movie_results?.[0] ? norm(d.movie_results[0], 'movie') : d.tv_results?.[0] ? norm(d.tv_results[0], 'tv') : null;
      if (hit) return hit;
    }
    if (!it.title) return null;
    for (const media of it.media ? [it.media] : ['movie', 'tv']) {
      for (const withYear of it.year ? [true, false] : [false]) {
        const params = { query: it.title };
        if (withYear) params[media === 'tv' ? 'first_air_date_year' : 'year'] = it.year;
        const r = (await tmdb(`search/${media}`, params)).results?.[0];
        if (r) return norm(r, media);
      }
    }
  } catch { /* titre ignoré */ }
  return null;
}

// Fusion sans écraser : une note ou un « vu » existant l'emporte. Renvoie true si le titre est nouveau.
function mergeImport(m, it) {
  const key = keyOf(m);
  const isNew = !state.library[key];
  const e = libEntry(m);
  if (it.rating && !e.rating) e.rating = it.rating;
  if ((it.seen || it.rating) && !e.seen) e.seenAt = it.watchedAt || Date.now();
  if (it.seen || it.rating) { e.seen = true; e.watchlist = false; }
  if (it.watchlist && !e.seen) e.watchlist = true;
  if (it.follow && m.media === 'tv' && !e.seen) e.follow = true;
  e.updatedAt = Math.max(e.updatedAt || 0, it.watchedAt || 0) || Date.now();
  if (!e.watchlist && !e.seen && !e.follow && !hasProgress(e)) { delete state.library[key]; return false; }
  return isNew;
}

// « État des sources » : ce qui marche, ce qui est cassé et ce que ça change.
async function loadHealth(ul) {
  try {
    const { sources } = await getJson('/api/health');
    ul.innerHTML = sources.map((s) => `<li class="health${s.ok ? '' : ' ko'}">
      <span class="dot" aria-hidden="true"></span>
      <span class="health-text"><b>${esc(s.label)}</b><small>${esc(s.ok ? s.detail : `En panne : ${s.detail}. ${s.effect || ''}`)}</small></span>
      <span class="health-state">${s.ok ? 'OK' : 'En panne'}</span></li>`).join('');
  } catch {
    ul.innerHTML = '<li class="note">Vérification impossible.</li>';
  }
}

function bindImport(box) {
  const input = box.querySelector('input[type=file]');
  const status = box.querySelector('.import-status');
  input.onchange = async () => {
    const file = input.files[0];
    if (!file) return;
    status.textContent = 'Lecture du fichier…';
    try {
      const { parseImport } = await import('./importers.js');
      const { source, items } = await parseImport(file);
      if (!items.length) throw new Error('Aucun titre reconnu dans ce fichier.');
      let done = 0;
      let added = 0;
      const missed = [];
      await mapLimit(items, 6, async (it) => {
        const m = await resolveImport(it);
        done++;
        if (done % 5 === 0 || done === items.length) status.textContent = `${source} : ${done} / ${items.length}`;
        if (!m) { missed.push(it.title); return; }
        if (mergeImport(m, it)) added++;
      });
      saveLibrary();
      foryouCache = null;
      const found = items.length - missed.length;
      status.textContent = `${source} : ${plural(found, 'titre reconnu', 'titres reconnus')} sur ${items.length}, ${plural(added, 'nouveau', 'nouveaux')} dans ta bibliothèque.`
        + (missed.length ? ` Introuvables : ${missed.slice(0, 5).join(', ')}${missed.length > 5 ? '…' : ''}` : '');
      if (currentView === 'list' || currentView === 'foryou') refreshView();
    } catch (err) {
      status.textContent = err.message;
    } finally {
      input.value = '';
    }
  };
}

// ─── Soirée : « Ce soir on regarde quoi ? » ──────────────────────────────────

let party = null; // état serveur de la soirée ouverte
let partyTab = 'deck';
let partyPoll = null;
let partyToken = 0;
const PARTY_NAMES = {
  8: 'Netflix', 119: 'Prime Video', 381: 'Canal+', 337: 'Disney+', 1899: 'HBO Max', 531: 'Paramount+', 350: 'Apple TV+',
  234: 'Arte', 1754: 'TF1+', 147: 'M6+', 300: 'Pluto TV', 538: 'Plex', 283: 'Crunchyroll', 415: 'ADN',
};
const providerName = (id) => cleanName(myProvider(id)?.name || PARTY_NAMES[id] || '');
const partyMe = () => (store.get('films.party')?.code === party?.code ? store.get('films.party').name : null);

async function fetchJson(url, body) {
  const r = await fetch(url, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || `Erreur ${r.status}`);
  return d;
}

function stopPartyPoll() {
  clearInterval(partyPoll);
  partyPoll = null;
}

async function renderParty(code) {
  const token = ++partyToken;
  const body = $('#party-body');
  stopPartyPoll();
  const saved = store.get('films.party');
  code = String(code || saved?.code || '').toUpperCase();
  if (!code) return partyHome(body);
  if (location.hash !== `#soiree/${code}`) history.replaceState({ view: 'party', code }, '', `#soiree/${code}`);
  body.innerHTML = '<div class="sk sk-title"></div><div class="sk sk-line short"></div>';
  try {
    party = await fetchJson(`/api/party/${code}`);
  } catch (err) {
    if (token !== partyToken) return;
    if (saved?.code === code) store.set('films.party', null);
    history.replaceState({ view: 'party' }, '', '#soiree');
    return partyHome(body, err.message);
  }
  if (token !== partyToken) return;
  const me = partyMe();
  if (!me || !party.members.some((m) => m.name === me)) return partyJoin(body);
  drawParty(body);
  partyPoll = setInterval(pollParty, 3000);
}

function partyHome(body, error = '') {
  const saved = store.get('films.party') || store.get('films.partyName');
  const mine = myProviderIds().filter((id) => id > 0);
  body.innerHTML = `<header class="page-head"><div><h1>Soirée</h1>
      <p class="subtitle">Ce soir on regarde quoi ? Chacun fait défiler la même pioche sur son téléphone. Un match : un titre que tout le monde aime, disponible sur un abonnement commun.</p></div></header>
    ${error ? `<p class="note warn">${esc(error)}</p>` : ''}
    <div class="party-start">
      <form class="party-card create">
        <h2>Lancer une soirée</h2>
        <label class="field"><input name="name" type="text" maxlength="30" required placeholder="Ton prénom" aria-label="Ton prénom" value="${esc(typeof saved === 'string' ? saved : saved?.name || '')}"></label>
        <p class="note">${mine.length ? `Pioche tirée de tes abonnements : ${esc(mine.map(providerName).filter((n, i, a) => n && a.indexOf(n) === i).join(', '))}.` : 'Coche d’abord tes abonnements dans Réglages.'}</p>
        <button type="submit" class="btn primary"${mine.length ? '' : ' disabled'}>Créer</button>
      </form>
      <form class="party-card join">
        <h2>Rejoindre</h2>
        <label class="field"><input name="code" type="text" maxlength="5" minlength="5" required pattern="[A-Za-z0-9]{5}" autocapitalize="characters" autocomplete="off" placeholder="Code à 5 caractères" aria-label="Code de la soirée"></label>
        <p class="note">Le code s'affiche chez la personne qui a lancé la soirée.</p>
        <button type="submit" class="btn">Rejoindre</button>
      </form>
    </div>`;
  const create = body.querySelector('.create');
  create.onsubmit = async (e) => {
    e.preventDefault();
    const name = create.name.value.trim();
    const btn = create.querySelector('button');
    btn.disabled = true;
    btn.textContent = 'Préparation de la pioche…';
    try {
      const s = await fetchJson('/api/party', { name, providers: mine });
      store.set('films.party', { code: s.code, name });
      store.set('films.partyName', name);
      go({ view: 'party', code: s.code }, `#soiree/${s.code}`);
      partyTab = 'deck';
      renderParty(s.code);
    } catch (err) {
      toast(err.message);
      btn.disabled = false;
      btn.textContent = 'Créer';
    }
  };
  const join = body.querySelector('.join');
  join.onsubmit = (e) => {
    e.preventDefault();
    const code = join.code.value.trim().toUpperCase();
    go({ view: 'party', code }, `#soiree/${code}`);
    renderParty(code);
  };
}

// Invité : prénom + ses abonnements (parmi ceux de la pioche).
function partyJoin(body) {
  const ids = [...new Set(party.deck.flatMap((d) => d.providers))].filter((id) => providerName(id));
  const counts = Object.fromEntries(ids.map((id) => [id, party.deck.filter((d) => d.providers.includes(id)).length]));
  ids.sort((a, b) => counts[b] - counts[a]);
  const host = party.members.find((m) => m.name === party.host);
  const name = store.get('films.partyName') || '';
  body.innerHTML = `<header class="page-head"><div><h1>Soirée <span class="party-code">${party.code}</span></h1>
      <p class="subtitle">Invitation de ${esc(party.host)} · ${plural(party.members.length, 'participant')}</p></div></header>
    <form class="party-card join-form">
      <h2>Rejoindre la soirée</h2>
      <label class="field"><input name="name" type="text" maxlength="30" required placeholder="Ton prénom" aria-label="Ton prénom" value="${esc(name)}"></label>
      <fieldset class="chips"><legend>Tes abonnements</legend>${ids.map((id) => `<label class="chip"><input type="checkbox" value="${id}"${host?.providers.includes(id) && myProviderIds().includes(id) ? ' checked' : ''}><span>${esc(providerName(id))}</span></label>`).join('')}</fieldset>
      <button type="submit" class="btn primary">Rejoindre</button>
      <button type="button" class="link other">Autre soirée</button>
    </form>`;
  const form = body.querySelector('.join-form');
  form.querySelector('.other').onclick = () => { store.set('films.party', null); history.replaceState({ view: 'party' }, '', '#soiree'); partyHome(body); };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const me = form.name.value.trim();
    const providers = [...form.querySelectorAll('input[type=checkbox]:checked')].map((c) => Number(c.value));
    try {
      party = await fetchJson(`/api/party/${party.code}/join`, { name: me, providers });
      store.set('films.party', { code: party.code, name: me });
      store.set('films.partyName', me);
      renderParty(party.code);
    } catch (err) {
      toast(err.message);
    }
  };
}

const partyCommon = () => party.common || [];
const partyDeck = () => (partyCommon().length ? party.deck.filter((d) => d.providers.some((id) => partyCommon().includes(id))) : party.deck);
const partyLikes = (key) => Object.values(party.votes).filter((v) => v[key] === true).length;

function partyHeadHtml() {
  const common = partyCommon().map(providerName).filter((n, i, a) => n && a.indexOf(n) === i);
  const names = party.members.map((m) => esc(m.name)).join(', ');
  return `<div><h1>Soirée <span class="party-code" title="Code de la soirée">${party.code}</span></h1>
      <p class="subtitle">${names}${party.members.length < 2 ? ' · invite quelqu’un avec le code ou le lien' : ''}</p>
      <p class="note${common.length ? '' : ' warn'}">${common.length ? `Abonnements communs : ${esc(common.join(', '))}` : 'Aucun abonnement en commun : pas de match possible.'}</p></div>
    <div class="party-tools">
      <button type="button" class="btn invite">${icon('share')}Inviter</button>
      <button type="button" class="btn leave">Quitter</button>
    </div>`;
}

function drawParty(body) {
  body.innerHTML = `<header class="page-head party-head"></header>
    <div class="seg" id="party-tabs" role="group" aria-label="Soirée">
      <button type="button" data-t="deck">Pioche</button><button type="button" data-t="matches">Matchs</button>
    </div>
    <div class="party-main"></div>`;
  updatePartyHead(body);
  body.querySelector('#party-tabs').onclick = (e) => {
    const t = e.target.closest('[data-t]')?.dataset.t;
    if (!t || t === partyTab) return;
    partyTab = t;
    drawPartyMain(body);
  };
  drawPartyMain(body);
}

function updatePartyHead(body) {
  const head = body.querySelector('.party-head');
  head.innerHTML = partyHeadHtml();
  head.querySelector('.invite').onclick = () => shareLink(`${location.origin}/#soiree/${party.code}`, `Soirée Films : ${party.code}`);
  head.querySelector('.leave').onclick = () => {
    stopPartyPoll();
    store.set('films.party', null);
    party = null;
    history.replaceState({ view: 'party' }, '', '#soiree');
    partyHome(body);
  };
  const n = party.matches.length;
  body.querySelectorAll('#party-tabs button').forEach((b) => {
    const on = b.dataset.t === partyTab;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', on);
    if (b.dataset.t === 'matches') b.textContent = n ? `Matchs (${n})` : 'Matchs';
  });
}

function drawPartyMain(body) {
  updatePartyHead(body);
  const main = body.querySelector('.party-main');
  if (partyTab === 'matches') return drawMatches(main);
  const me = partyMe();
  const deck = partyDeck();
  const voted = party.votes[me] || {};
  const next = deck.find((d) => !(d.key in voted));
  const done = deck.filter((d) => d.key in voted).length;
  if (!next) {
    main.innerHTML = `<p class="empty">Pioche terminée (${plural(done, 'titre')}). Regarde les matchs.</p>`;
    return;
  }
  const where = next.providers.filter((id) => !partyCommon().length || partyCommon().includes(id)).map(providerName).filter((n, i, a) => n && a.indexOf(n) === i);
  const info = [year(next.release_date), kindLabel(next.media), next.vote_count ? `${note(next.vote_average)}/10` : ''].filter(Boolean).join(' · ');
  main.innerHTML = `<div class="swipe" aria-live="polite">
      <p class="swipe-progress">${done + 1} / ${deck.length}</p>
      <article class="swipe-card" tabindex="0" aria-label="${esc(next.title)}">
        <div class="swipe-poster">${next.poster_path ? `<img src="${img(next.poster_path, 'w500')}" alt="" draggable="false">` : `<div class="noposter"><span>${esc(next.title)}</span></div>`}
          <span class="swipe-stamp like">J'aime</span><span class="swipe-stamp pass">Je passe</span></div>
        <div class="swipe-text"><h2>${esc(next.title)}</h2><p class="sub">${esc(info)}${where.length ? ` · ${esc(where.join(', '))}` : ''}</p>
          <p class="swipe-overview">${esc(next.overview || '')}</p>
          <button type="button" class="link details">Voir la fiche</button></div>
      </article>
      <div class="swipe-actions">
        <button type="button" class="btn round pass" aria-label="Je passe" title="Je passe (flèche gauche)">${icon('thumb-down')}</button>
        <button type="button" class="btn round like" aria-label="J'aime" title="J'aime (flèche droite)">${icon('thumb-up')}</button>
      </div>
      <p class="note swipe-help">Glisse la carte, ou utilise les flèches ← →.</p>
    </div>`;
  const cardEl = main.querySelector('.swipe-card');
  main.querySelector('.details').onclick = () => openTitle(next.media, next.id);
  main.querySelector('.swipe-actions .pass').onclick = () => partyVote(next, false, cardEl);
  main.querySelector('.swipe-actions .like').onclick = () => partyVote(next, true, cardEl);
  bindSwipe(cardEl, (like) => partyVote(next, like, cardEl));
}

// Glisser la carte : au-delà de 80 px, vote ; sinon retour au centre.
function bindSwipe(el, onVote) {
  let x0 = null;
  let dx = 0;
  el.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    x0 = e.clientX;
    dx = 0;
    el.setPointerCapture(e.pointerId);
    el.classList.add('dragging');
  });
  el.addEventListener('pointermove', (e) => {
    if (x0 === null) return;
    dx = e.clientX - x0;
    el.style.transform = `translateX(${dx}px) rotate(${dx / 20}deg)`;
    el.dataset.lean = dx > 30 ? 'like' : dx < -30 ? 'pass' : '';
  });
  const end = () => {
    if (x0 === null) return;
    x0 = null;
    el.classList.remove('dragging');
    if (Math.abs(dx) > 80) onVote(dx > 0);
    else { el.style.transform = ''; el.dataset.lean = ''; }
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
}

async function partyVote(item, like, cardEl) {
  const me = partyMe();
  if (!me || cardEl?.dataset.gone) return;
  if (cardEl) {
    cardEl.dataset.gone = '1';
    cardEl.dataset.lean = like ? 'like' : 'pass';
    cardEl.classList.add('gone');
    cardEl.style.transform = `translateX(${like ? 120 : -120}%) rotate(${like ? 12 : -12}deg)`;
  }
  (party.votes[me] ||= {})[item.key] = like;
  announce(`${item.title} : ${like ? "j'aime" : 'je passe'}`);
  const before = new Set(party.matches);
  setTimeout(() => { if (currentView === 'party' && partyTab === 'deck') drawPartyMain($('#party-body')); }, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 220);
  try {
    party = await fetchJson(`/api/party/${party.code}/vote`, { name: me, key: item.key, like });
    announceMatches(before);
    updatePartyHead($('#party-body'));
  } catch (err) {
    toast(err.message);
  }
}

function announceMatches(before) {
  for (const key of party.matches) {
    if (before.has(key)) continue;
    const d = party.deck.find((x) => x.key === key);
    if (d) toast(`Match : ${d.title}`);
  }
}

function drawMatches(main) {
  const byKey = new Map(party.deck.map((d) => [d.key, d]));
  const matches = party.matches.map((k) => byKey.get(k)).filter(Boolean).map((d) => norm({ ...d, _role: 'Tout le monde aime' }));
  if (matches.length) {
    main.innerHTML = '<div class="grid"></div>';
    renderGrid(main.firstElementChild, matches);
    return;
  }
  // Pas encore de match : les titres les plus aimés.
  const liked = partyDeck().map((d) => ({ d, n: partyLikes(d.key) })).filter((x) => x.n).sort((a, b) => b.n - a.n).slice(0, 24)
    .map(({ d, n }) => norm({ ...d, _role: `${n} / ${party.members.length} aiment` }));
  main.innerHTML = `<p class="note">${party.members.length < 2 ? 'Les matchs apparaissent dès que quelqu’un rejoint la soirée.' : 'Pas encore de match. Les plus aimés pour l’instant :'}</p><div class="grid"></div>`;
  renderGrid(main.querySelector('.grid'), liked, { empty: 'Personne n’a encore aimé de titre.' });
}

async function pollParty() {
  if (currentView !== 'party' || !party || document.hidden) return;
  try {
    const before = new Set(party.matches);
    const sig = JSON.stringify([party.members, party.matches]);
    const next = await fetchJson(`/api/party/${party.code}`);
    if (!party || next.code !== party.code) return;
    party = next;
    announceMatches(before);
    if (JSON.stringify([party.members, party.matches]) === sig) return;
    const body = $('#party-body');
    if (partyTab === 'matches') drawPartyMain(body);
    else updatePartyHead(body);
  } catch { /* soirée expirée : on garde l'affichage */ }
}

// ← → : vote dans la pioche (avant la navigation spatiale, d'où la capture).
document.addEventListener('keydown', (e) => {
  if (currentView !== 'party' || partyTab !== 'deck' || document.querySelector('dialog[open]')) return;
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  const el = document.activeElement;
  if (el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable)) return;
  const btn = $(`#party-body .swipe-actions .${e.key === 'ArrowRight' ? 'like' : 'pass'}`);
  if (!btn) return;
  e.preventDefault();
  btn.click();
}, true);

// ─── Navigation ──────────────────────────────────────────────────────────────

let currentView = 'home';

function showView(name) {
  if (name !== 'discover') closeFilters();
  if (name !== 'party') stopPartyPoll();
  closeAlerts();
  currentView = name;
  document.querySelectorAll('.view').forEach((v) => { v.hidden = v.id !== `view-${name}`; });
  document.querySelectorAll('#tabs button').forEach((b) => {
    const on = b.dataset.view === name;
    b.classList.toggle('active', on);
    if (on) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  movePill();
}

// Pastille de l'onglet actif : glisse d'un onglet à l'autre, masquée hors onglets (recherche, personne).
function movePill() {
  const tabs = $('#tabs');
  const pill = tabs.querySelector('.tab-pill');
  const btn = tabs.querySelector('button.active');
  if (!btn?.offsetWidth) { pill.style.opacity = '0'; return; }
  const place = () => {
    pill.style.width = `${btn.offsetWidth}px`;
    pill.style.transform = `translateX(${btn.offsetLeft}px)`;
  };
  // Réapparition (premier affichage, retour d'une recherche) : posée sans glisser, puis fondu.
  if (pill.style.opacity !== '1') {
    tabs.classList.remove('ready');
    place();
    void pill.offsetWidth;
    tabs.classList.add('ready');
  }
  place();
  pill.style.opacity = '1';
}

function refreshView() {
  if (currentView === 'home') renderHome();
  if (currentView === 'service') renderService(location.hash.match(/^#service\/(-?\d+)/)?.[1]);
  if (currentView === 'discover') runDiscover();
  if (currentView === 'foryou') renderForYou();
  if (currentView === 'list') renderList();
  if (currentView === 'new') renderNew();
  if (currentView === 'party') renderParty(location.hash.match(/^#soiree\/(\w{5})/)?.[1]);
  if (currentView === 'search') runSearch($('#search-input').value.trim(), { push: false });
  if (currentView === 'person') openPerson(personState.id, { push: false });
}

// Historique : le bouton « précédent » du navigateur/souris ramène à la vue d'avant.
// Adresses : #accueil, #service/<id>, #discover, #nouveautes, #foryou, #list, #soiree[/<code>], #recherche/<texte>, #personne/<id>,
//   #film/<id>, #serie/<id> (fiche ouverte par-dessus l'accueil, liens des pages publiques).
const HASH = { home: 'accueil', new: 'nouveautes', party: 'soiree' };
let pushed = 0;
function go(s, hash) {
  if (location.hash === hash) return;
  history.pushState(s, '', hash);
  pushed++;
}

function parseHash() {
  const [kind, arg = ''] = decodeURIComponent(location.hash.slice(1)).split(/\/(.*)/);
  if (kind === 'personne' && Number(arg)) return { view: 'person', id: Number(arg) };
  if (kind === 'recherche' && arg) return { view: 'search', q: arg };
  if (['discover', 'foryou', 'list'].includes(kind)) return { view: kind };
  if (kind === 'service' && Number(arg)) return { view: 'service' };
  if (kind === 'nouveautes') return { view: 'new' };
  if (kind === 'soiree') return { view: 'party', code: /^\w{5}$/.test(arg) ? arg.toUpperCase() : null };
  if ((kind === 'film' || kind === 'serie') && parseInt(arg, 10)) return { view: 'home', open: { media: kind === 'serie' ? 'tv' : 'movie', id: parseInt(arg, 10) } };
  return { view: 'home' };
}

function route(s) {
  if ($('#modal').open) $('#modal').close();
  if (s.view === 'person') return openPerson(s.id, { push: false });
  if (s.view === 'search') return runSearch(s.q, { push: false });
  showView(s.view);
  if (s.view === 'party') return renderParty(s.code);
  refreshView();
  if (s.open) openTitle(s.open.media, s.open.id);
}

function goBack() {
  if (pushed > 0) { pushed--; history.back(); }
  else { history.replaceState({ view: 'home' }, '', '#accueil'); route({ view: 'home' }); }
}

const focusSearch = () => {
  const input = $('#search-input');
  input.focus();
  input.select();
};

function bindNav() {
  // Onglet déjà ouvert (ou logo sur l'accueil) : retour en haut, comme sur iOS.
  const home = (view) => {
    if (view === currentView) return window.scrollTo({ top: 0, behavior: 'smooth' });
    go({ view }, `#${HASH[view] || view}`);
    showView(view);
    window.scrollTo(0, 0);
    refreshView();
  };
  $('#tabs').onclick = (e) => {
    const view = e.target.closest('button')?.dataset.view;
    if (view) home(view);
  };
  $('.brand').onclick = (e) => {
    e.preventDefault();
    home('home');
  };
  window.addEventListener('popstate', (e) => {
    pushed = Math.max(0, pushed - 1);
    route(e.state || parseHash());
  });
  // Tout nom de personne (fiche film, recherche) ouvre sa page.
  document.addEventListener('click', (e) => {
    const link = e.target.closest('[data-person]');
    if (!link || e.metaKey || e.ctrlKey) return;
    e.preventDefault();
    openPerson(Number(link.dataset.person));
  });
  $('#party-btn').onclick = () => home('party');
  $('#new-tabs').onclick = (e) => {
    const tab = e.target.closest('button')?.dataset.new;
    if (!tab || tab === newTab) return;
    newTab = tab;
    renderNew();
  };
  // Fiche ouverte depuis un lien (#film/<id>) : à la fermeture, l'adresse revient sur l'accueil.
  $('#modal').addEventListener('close', () => {
    if (/^#(film|serie)\//.test(location.hash)) history.replaceState({ view: 'home' }, '', '#accueil');
  });
  const listTabs = $('#list-tabs');
  const markListTab = () => listTabs.querySelectorAll('button').forEach((b) => {
    b.classList.toggle('active', b.dataset.list === listTab);
    b.setAttribute('aria-pressed', b.dataset.list === listTab);
  });
  markListTab();
  listTabs.onclick = (e) => {
    const tab = e.target.closest('button')?.dataset.list;
    if (!tab || (tab === listTab && !openListId && !openParcoursId)) return;
    listTab = tab;
    openListId = null;
    openParcoursId = null;
    markListTab();
    renderList();
  };
  $('#seen-mode').onclick = (e) => {
    const v = e.target.closest('[data-seen-view]')?.dataset.seenView;
    if (!v || v === (state.settings.seenView || 'grid')) return;
    state.settings.seenView = v;
    saveSettings();
    renderList();
  };
  $('#search-form').onsubmit = (e) => {
    e.preventDefault();
    const input = $('#search-input');
    const q = input.value.trim();
    if (!q) return;
    runSearch(q);
    // Écran tactile : on range le clavier pour laisser voir les résultats.
    if (matchMedia('(hover: none)').matches) input.blur();
  };
  // Panneau des filtres.
  $('#scrim').onclick = closeFilters;
  $('#filters-close').onclick = closeFilters;
  $('#filters-done').onclick = closeFilters;
  $('#filters-reset').onclick = resetPanelFilters;
  // Défilement infini ; le bouton prend le relais après une erreur.
  $('#discover-more').onclick = () => { autoMore = true; runDiscover({ more: true }); };
  moreObserver.observe($('#discover-more'));
  $('#settings-btn').onclick = () => openSettings();
  $('#tonight-btn').onclick = openTonight;
  $('#festival-btn').onclick = openFestival;
  $('#zap-btn').onclick = () => openZap(watchers().some((p) => hasSignal(p.lib, p.signals)) ? 'foryou' : 'subs');
  $('#zap-new-btn').onclick = () => openZap(newTab === 'cinema' ? 'cinema' : 'subs');
  $('#import-btn').onclick = () => openSettings('import');
  document.querySelectorAll('[data-close]').forEach((b) => { b.onclick = () => b.closest('dialog').close(); });
  for (const dlg of [$('#modal'), $('#settings'), $('#player'), $('#tonight'), $('#festival'), $('#zap'), $('#rate')]) {
    dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
  }
  // ⌘K / Ctrl+K ou « / » : recherche. Échap : ferme le panneau des filtres, sinon quitte la recherche.
  document.addEventListener('keydown', (e) => {
    const el = document.activeElement;
    const typing = el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable);
    if ((e.metaKey || e.ctrlKey) && e.key?.toLowerCase() === 'k') {
      e.preventDefault();
      document.querySelectorAll('dialog[open]').forEach((d) => d.close());
      closeFilters();
      focusSearch();
    } else if (e.key === '/' && !typing && !document.querySelector('dialog[open]')) {
      e.preventDefault();
      focusSearch();
    } else if (e.key === 'Escape' && !document.querySelector('dialog[open]')) {
      if (filtersOpen()) closeFilters();
      else if (el === $('#search-input')) el.blur();
    }
  });
  // Pastille des onglets recalée sans animation (redimensionnement, polices chargées).
  const tabs = $('#tabs');
  const placePill = () => {
    tabs.classList.remove('ready');
    movePill();
    requestAnimationFrame(() => tabs.classList.add('ready'));
  };
  window.addEventListener('resize', placePill);
  document.fonts?.ready.then(placePill);
}

// ─── Démarrage ───────────────────────────────────────────────────────────────

function showSetup() {
  $('#app').hidden = true;
  const box = $('#setup');
  box.hidden = false;
  box.innerHTML = `
    <h2>Une clé gratuite, et c'est prêt</h2>
    <p>Films lit les affiches, les notes et les disponibilités sur TMDB. Chacun utilise sa propre clé : gratuite, sans carte bancaire, deux minutes.</p>
    <ol>
      <li>Crée un compte sur <a href="https://www.themoviedb.org/signup" target="_blank" rel="noopener">themoviedb.org</a>.</li>
      <li>Ouvre <a href="https://www.themoviedb.org/settings/api" target="_blank" rel="noopener">Paramètres, API</a> et demande une clé pour un usage personnel.</li>
      <li>Copie la <b>clé d'API</b> ou le <b>jeton d'accès en lecture</b>, puis colle-le ici.</li>
    </ol>
    <form class="setup-form">
      <label class="field"><input type="text" name="key" required autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Clé TMDB" aria-label="Clé TMDB" aria-describedby="setup-msg"></label>
      <button type="submit" class="btn primary">Continuer</button>
    </form>
    <p class="setup-msg" id="setup-msg" role="status">Elle reste sur cet ordinateur.</p>`;
  const form = box.querySelector('form');
  const msg = box.querySelector('.setup-msg');
  form.onsubmit = async (e) => {
    e.preventDefault();
    const btn = form.querySelector('button');
    btn.disabled = true;
    msg.classList.remove('error');
    msg.textContent = 'Vérification…';
    try {
      const r = await fetch('/api/setup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: form.key.value }) });
      if (!r.ok && r.status !== 409) throw new Error((await r.json().catch(() => ({}))).error || 'Erreur inattendue.');
      location.reload();
    } catch (err) {
      msg.classList.add('error');
      msg.textContent = err instanceof TypeError ? "Films ne répond plus. Relance l'appli, puis réessaie." : err.message;
      btn.disabled = false;
    }
  };
}

async function init() {
  const status = await getJson('/api/status');
  if (!status.hasToken) return showSetup();
  state.region = status.region;
  state.llm = status.llm?.engine && status.llm.engine !== 'rules' ? status.llm.engine : null;

  const [settings, library, lists, people, signals, movieGenres, tvGenres] = await Promise.all([
    getJson('/api/settings'),
    getJson('/api/library'),
    getJson('/api/lists').catch(() => ({})),
    getJson('/api/people').catch(() => ({})),
    getJson('/api/signals').catch(() => ({})),
    tmdb('genre/movie/list'),
    tmdb('genre/tv/list'),
  ]);
  state.settings = settings;
  state.lists = lists && typeof lists === 'object' && !lists.error ? lists : {};
  state.people = people && typeof people === 'object' && !people.error ? people : {};
  state.signals = signals && typeof signals === 'object' && !signals.error ? signals : {};
  state.genreIds = { movie: movieGenres.genres.map((g) => g.id), tv: tvGenres.genres.map((g) => g.id) };
  state.genreNames = Object.fromEntries([...tvGenres.genres, ...movieGenres.genres].map((g) => [g.id, g.name]));
  // Ancienne bibliothèque (films seuls, clé = id) → clés 'movie:id'.
  state.library = Object.fromEntries(Object.entries(library).map(([k, e]) => (k.includes(':') ? [k, e] : [`movie:${k}`, { ...e, media: 'movie' }])));
  if (Object.keys(library).some((k) => !k.includes(':'))) saveLibrary();
  // Anciens réglages (cases « Mes abonnements » / « Replay ») remplacés par « Où regarder ».
  const saved = { ...(settings.filters || {}) };
  delete saved.myServices;
  delete saved.replayOnly;
  state.filterValues = forMedia({ ...defaultValues(), ...saved });
  // Personnes ajoutées avant le choix du rôle : rôle = leur métier principal.
  if (state.filterValues.people.some((p) => !p.role)) {
    state.filterValues.people = await Promise.all(state.filterValues.people.map(async (p) => (p.role ? p
      : { ...p, role: DEPT_TAB[(await tmdb(`person/${p.id}`).catch(() => ({}))).known_for_department] || 'any' })));
  }

  if (!settings.providers) await autodetectProviders();

  bindNav();
  bindAlerts();
  bindWho();
  bindHeaderSearch();
  renderPresets();
  renderFilters();
  const start = parseHash();
  history.replaceState(start, '', location.hash || '#accueil');
  route(start);
  replayReady = loadReplay(); // en arrière-plan : relance l'affichage quand le catalogue replay est prêt
  appReady = true;
  checkReturn({ loaded: true });
  syncWatchlog();
}

init().catch((err) => {
  document.body.insertAdjacentHTML('beforeend', `<p class="empty error">Erreur : ${esc(err.message)}</p>`);
});
