// Extension Chrome : content.js et background.js exécutés dans un faux navigateur (vm), sans Chrome.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const CONTENT = readFileSync(new URL('../extension/content.js', import.meta.url), 'utf8');
const BACKGROUND = readFileSync(new URL('../extension/background.js', import.meta.url), 'utf8');
const DIAGNOSE = readFileSync(new URL('../extension/diagnose.js', import.meta.url), 'utf8');
const MANIFEST = JSON.parse(readFileSync(new URL('../extension/manifest.json', import.meta.url), 'utf8'));

const el = (textContent, children = {}) => ({
  textContent,
  querySelector: (s) => children[s]?.[0] || null,
  querySelectorAll: (s) => children[s] || [],
});
const video = (o) => ({ tagName: 'VIDEO', paused: false, ended: false, getBoundingClientRect: () => ({ width: 1280, height: 720 }), ...o });

// Page fausse : sélecteur → éléments. Renvoie les messages envoyés et de quoi faire avancer le minuteur.
function page({ host, path = '/', nodes = {}, title = '', mediaSession = null, top = true }) {
  const sent = [];
  const listeners = {};
  let tick = null;
  const document = {
    title, hidden: false,
    querySelector: (s) => nodes[s]?.[0] || null,
    querySelectorAll: (s) => nodes[s] || [],
    addEventListener: (ev, fn) => { (listeners[ev] ||= []).push(fn); },
  };
  const window = { addEventListener: () => {} };
  window.top = top ? window : {};
  let now = 1_000_000;
  const ctx = {
    document, window, location: { hostname: host, pathname: path, origin: `https://${host}` },
    navigator: { mediaSession: mediaSession ? { metadata: mediaSession } : {} },
    chrome: { runtime: { sendMessage: (m) => { sent.push(m); return Promise.resolve(); } } },
    setInterval: (fn) => { tick = fn; return 1; }, clearInterval: () => {},
    Date: { now: () => now },
  };
  ctx.window = Object.assign(window, ctx);
  vm.createContext(ctx);
  vm.runInContext(CONTENT, ctx);
  return {
    sent, window,
    inject: () => vm.runInContext(CONTENT, ctx), // nouvelle injection dans le même cadre

    advance: (ms) => { now += ms; tick?.(); },
    fire: (ev, target) => listeners[ev]?.forEach((fn) => fn({ target })),
    nodes,
  };
}

test('content : Netflix, titre et épisode lus dans le lecteur, gardés quand les commandes disparaissent', () => {
  const title = el('Dark S1:E3 Passé et présent', { h4: [el('Dark')], span: [el('S1:E3'), el('Passé et présent')] });
  const v = video({ duration: 3000, currentTime: 600 });
  const p = page({ host: 'www.netflix.com', path: '/watch/80100172', nodes: { '[data-uia="video-title"]': [title], video: [v] } });
  p.advance(5000);
  assert.equal(p.sent.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(p.sent[0])), {
    type: 'ping', service: 'netflix', path: '/watch/80100172', page: 'https://www.netflix.com/watch/80100172',
    meta: { title: 'Dark', episodeTitle: 'S1:E3 Passé et présent' },
    video: { position: 600, duration: 3000, ended: false },
  });
  delete p.nodes['[data-uia="video-title"]']; // commandes masquées
  p.advance(10_000);
  assert.equal(p.sent.length, 1, 'pas plus d’un envoi toutes les 30 s');
  v.currentTime = 640;
  p.advance(30_000);
  assert.equal(p.sent.length, 2);
  assert.equal(p.sent[1].meta.title, 'Dark');
  v.paused = true;
  p.advance(3000);
  p.fire('pause', v);
  p.advance(60_000);
  assert.equal(p.sent.length, 3, 'pause envoyée, puis plus rien tant que c’est en pause');
});

test('content : bandes-annonces et pages hors plateforme ignorées', () => {
  const trailer = page({ host: 'www.netflix.com', path: '/browse', nodes: { video: [video({ duration: 120, currentTime: 30 })] }, title: 'Netflix' });
  trailer.advance(60_000);
  assert.equal(trailer.sent.length, 0);
  const other = page({ host: 'www.youtube.com', nodes: { video: [video({ duration: 3000, currentTime: 60 })] } });
  other.advance(60_000);
  assert.equal(other.sent.length, 0);
});

test('content : repli sur mediaSession puis sur le titre de l’onglet', () => {
  const v = video({ duration: 2400, currentTime: 100 });
  const apple = page({ host: 'tv.apple.com', nodes: { video: [v] }, mediaSession: { title: 'S2, E4 · Le départ', artist: 'Severance' } });
  apple.advance(5000);
  assert.deepEqual({ ...apple.sent[0].meta }, { title: 'Severance', episodeTitle: 'S2, E4 · Le départ' });
  const prime = page({ host: 'www.primevideo.com', nodes: { video: [v] }, title: 'Prime Video: Mission: Impossible' });
  prime.advance(5000);
  assert.equal(prime.sent[0].meta.title, 'Mission: Impossible');
  const canal = page({ host: 'www.canalplus.com', nodes: { video: [v] }, title: 'Regarder Le Bureau des légendes en streaming | CANAL+' });
  canal.advance(5000);
  assert.equal(canal.sent[0].meta.title, 'Le Bureau des légendes');
});

test('content : Crunchyroll, le titre de la page part seul, le lecteur (iframe) envoie sans titre', () => {
  const pageTop = page({ host: 'www.crunchyroll.com', path: '/watch/G1', nodes: { '[data-t="show-title-link"] h4': [el('Frieren')], 'h1.title': [el('E5 - Le mage')] } });
  pageTop.advance(5000);
  assert.deepEqual(JSON.parse(JSON.stringify(pageTop.sent)), [{ type: 'meta', service: 'crunchyroll', path: '/watch/G1', page: 'https://www.crunchyroll.com/watch/G1', meta: { title: 'Frieren', episodeTitle: 'E5 - Le mage' } }]);
  const frame = page({ host: 'static.crunchyroll.com', path: '/vilos/player.html', top: false, title: 'Vilos', nodes: { video: [video({ duration: 1440, currentTime: 300 })] } });
  frame.advance(5000);
  assert.equal(frame.sent[0].meta, null);
  assert.equal(frame.sent[0].page, null, 'le cadre du lecteur n’a pas l’adresse de l’épisode');
});

test('content : Canal+, le lecteur n’affiche que l’épisode, la série vient de l’adresse ou de l’en-tête', () => {
  const v = video({ duration: 1260, currentTime: 200 });
  const ms = { title: 'Episode 9 : La triangulation des asperges', artist: 'CANAL+' };
  const bySlug = page({ host: 'www.canalplus.com', path: '/series/the-big-bang-theory-saison-2/h/40421046_50889', nodes: { video: [v] }, mediaSession: ms });
  bySlug.advance(5000);
  assert.deepEqual({ ...bySlug.sent[0].meta }, { title: 'the big bang theory', episodeTitle: 'Episode 9 : La triangulation des asperges', season: 2, episode: 9 });
  const byHeader = page({ host: 'www.canalplus.com', path: '/live/', nodes: { video: [v], h2: [el('THE BIG BANG THEORY - SAISON 2')] }, mediaSession: ms });
  byHeader.advance(5000);
  assert.deepEqual({ ...byHeader.sent[0].meta }, { title: 'THE BIG BANG THEORY', episodeTitle: 'Episode 9 : La triangulation des asperges', season: 2, episode: 9 });
  // Forme réelle de Canal+ : la série et la saison en titre, l'épisode à la place de l'artiste.
  const real = page({ host: 'www.canalplus.com', path: '/series/the-big-bang-theory-saison-2/h/40421046_50889', nodes: { video: [v] },
    mediaSession: { title: 'The Big Bang Theory - Saison 2', artist: 'Episode 9 : La triangulation des asperges' } });
  real.advance(5000);
  assert.deepEqual({ ...real.sent[0].meta }, { title: 'The Big Bang Theory', episodeTitle: 'Episode 9 : La triangulation des asperges', season: 2, episode: 9 });
  // Lignes inversées, saison seulement dans l'adresse.
  const swapped = page({ host: 'www.canalplus.com', path: '/series/the-big-bang-theory-saison-2/h/1', nodes: { video: [v] },
    mediaSession: { title: 'Episode 9 : La triangulation des asperges', artist: 'The Big Bang Theory' } });
  swapped.advance(5000);
  assert.deepEqual({ ...swapped.sent[0].meta }, { title: 'The Big Bang Theory', episodeTitle: 'Episode 9 : La triangulation des asperges', season: 2, episode: 9 });
  const film = page({ host: 'www.canalplus.com', path: '/cinema/dune/h/1', nodes: { video: [v] }, mediaSession: { title: 'Dune' } });
  film.advance(5000);
  assert.deepEqual({ ...film.sent[0].meta }, { title: 'Dune', episodeTitle: '' });
});

// background.js : faux chrome.* ; fetch capturé.
function worker({ local = {}, fetchImpl, tabs = [] }) {
  const store = { local: { ...local }, session: {} };
  const area = (name) => ({
    get: async (keys) => {
      const ks = typeof keys === 'string' ? [keys] : keys;
      return Object.fromEntries(ks.filter((k) => k in store[name]).map((k) => [k, store[name][k]]));
    },
    set: async (o) => { Object.assign(store[name], o); },
    remove: async (k) => { delete store[name][k]; },
  });
  let onMessage = null;
  let onInstalled = null;
  const injected = [];
  const ctx = {
    chrome: {
      storage: { local: area('local'), session: area('session') },
      runtime: {
        onMessage: { addListener: (fn) => { onMessage = fn; } },
        onInstalled: { addListener: (fn) => { onInstalled = fn; } },
        getManifest: () => MANIFEST,
      },
      tabs: {
        onRemoved: { addListener: () => {} },
        query: async ({ url }) => (url.includes('*://*.netflix.com/*') ? tabs : []),
      },
      scripting: {
        executeScript: async ({ target, files }) => {
          if (target.allFrames && target.tabId === 2) throw new Error('Cannot access contents of the page');
          injected.push({ ...target, files });
          return [];
        },
      },
    },
    fetch: fetchImpl, Date, Math, JSON,
  };
  vm.runInNewContext(BACKGROUND, ctx);
  const message = (msg, sender) => new Promise((resolve) => onMessage(msg, sender, resolve));
  return { store, message, injected, install: () => onInstalled?.() };
}

test('background : relaie vers localhost, titre de la page pour le lecteur en iframe', async () => {
  const calls = [];
  const w = worker({
    local: { port: 4399 },
    fetchImpl: async (url, init) => {
      calls.push({ url, body: JSON.parse(init.body) });
      return { ok: true, status: 200, json: async () => ({ session: { name: 'Frieren', key: 'tv:209867', season: 1, episode: 5 } }) };
    },
  });
  await w.message({ type: 'meta', service: 'crunchyroll', path: '/watch/G1', page: 'https://www.crunchyroll.com/watch/G1', meta: { title: 'Frieren', episodeTitle: 'S1 E5' } }, { tab: { id: 7 }, frameId: 0 });
  await w.message({ type: 'ping', service: 'crunchyroll', path: '/vilos', meta: null, video: { position: 300, duration: 1440, ended: false } }, { tab: { id: 7 }, frameId: 3 });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'http://localhost:4399/api/watchlog');
  assert.equal(calls[0].body.title, 'Frieren');
  assert.equal(calls[0].body.episodeTitle, 'S1 E5');
  assert.equal(calls[0].body.url, 'https://www.crunchyroll.com/watch/G1', 'adresse de la page pour « Reprendre »');
  assert.equal(w.store.local.status.episode, 'S1E5');
  assert.equal(w.store.local.status.pct, 21);
  // Page principale passée à l'épisode suivant sans titre lisible : l'ancien titre ne sert pas.
  await w.message({ type: 'ping', service: 'netflix', path: '/watch/2', meta: null, video: { position: 60, duration: 3000 } }, { tab: { id: 7 }, frameId: 0 });
  assert.equal(calls.length, 1);
  assert.equal(w.store.local.status.error, 'Titre introuvable sur la page.');
});

test('background : suivi coupé, serveur arrêté', async () => {
  const off = worker({ local: { enabled: false }, fetchImpl: async () => { throw new Error('ne doit pas être appelé'); } });
  await off.message({ type: 'ping', service: 'netflix', path: '/w', meta: { title: 'Dark' }, video: { position: 60, duration: 3000 } }, { tab: { id: 1 }, frameId: 0 });
  assert.equal(off.store.local.status, undefined);
  const down = worker({ fetchImpl: async () => { throw new TypeError('Failed to fetch'); } });
  await down.message({ type: 'ping', service: 'netflix', path: '/w', meta: { title: 'Dark' }, video: { position: 60, duration: 3000 } }, { tab: { id: 1 }, frameId: 0 });
  assert.match(down.store.local.status.error, /gardée/);
  assert.equal(down.store.local.queue.length, 1);
});

test('background : file d’attente, les lectures gardées partent avec leur heure quand l’appli revient', async () => {
  let up = false;
  const calls = [];
  const w = worker({ fetchImpl: async (url, init) => {
    if (!up) throw new TypeError('Failed to fetch');
    calls.push(JSON.parse(init.body));
    return { ok: true, status: 200, json: async () => ({ session: {} }) };
  } });
  const ping = (title, position) => w.message({ type: 'ping', service: 'netflix', path: `/watch/${title}`, page: `https://www.netflix.com/watch/${title}`,
    meta: { title }, video: { position, duration: 3000 } }, { tab: { id: 1 }, frameId: 0 });
  await ping('Dark', 60);
  await ping('Dark', 900); // même titre : seule la dernière position est gardée
  await ping('Lupin', 120);
  assert.equal(w.store.local.queue.length, 2);
  assert.equal(w.store.local.queue[0].position, 900);
  assert.ok(w.store.local.queue[0].at > 0);
  up = true;
  await w.message({ type: 'flush' }, {});
  assert.deepEqual(calls.map((c) => [c.title, c.position, typeof c.at]), [['Dark', 900, 'number'], ['Lupin', 120, 'number']]);
  assert.equal(w.store.local.queue.length, 0);
  assert.match(w.store.local.status.title, /2 lectures gardées envoyées/);
});

test('content : Netflix avec pub, « … commencera après la pub » jamais pris pour le titre', () => {
  const v = video({ duration: 3000, currentTime: 600 });
  const ad = el('Lupin commencera après la pub');
  const p = page({ host: 'www.netflix.com', path: '/watch/1', nodes: { '[data-uia="video-title"]': [ad], video: [v] } });
  p.advance(5000);
  assert.deepEqual({ ...p.sent[0].meta }, { title: 'Lupin', episodeTitle: '' }, 'faute de mieux : le nom seul');
  p.nodes['[data-uia="video-title"]'] = [el('Lupin S1:E3 Chapitre 3', { h4: [el('Lupin')], span: [el('S1:E3'), el('Chapitre 3')] })];
  p.advance(30_000);
  assert.equal(p.sent[1].meta.episodeTitle, 'S1:E3 Chapitre 3');
  p.nodes['[data-uia="video-title"]'] = [el('Lupin reprendra après la pub')];
  p.advance(30_000);
  assert.equal(p.sent[2].meta.episodeTitle, 'S1:E3 Chapitre 3', 'le vrai titre reste');
});

test('content : une seule instance par cadre, durée Infinity lue dans la zone accessible, état pour la fenêtre', () => {
  const v = video({ duration: Infinity, currentTime: 120, seekable: { length: 1, end: () => 2700 } });
  const p = page({ host: 'www.canalplus.com', path: '/live', nodes: { video: [v] }, title: 'Regarder Engrenages | CANAL+' });
  p.inject();
  p.advance(5000);
  assert.equal(p.sent.length, 1, 'injectée deux fois, envoie une fois');
  assert.equal(p.sent[0].video.duration, 2700);
  const probe = p.window.__filmsWatch.probe();
  assert.equal(probe.service, 'canal');
  assert.equal(probe.picked.duration, 2700);
  assert.equal(probe.meta.title, 'Engrenages');
  assert.ok(probe.lastSent > 0);
});

test('background : content.js placé dans les onglets déjà ouverts à l’installation', async () => {
  assert.ok(MANIFEST.permissions.includes('scripting'));
  for (const m of MANIFEST.content_scripts[0].matches) assert.ok(MANIFEST.host_permissions.includes(m), m);
  const w = worker({ fetchImpl: async () => ({}), tabs: [{ id: 1 }, { id: 2 }] });
  await w.install();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(w.injected.map(({ tabId, allFrames, files }) => [tabId, allFrames, files[0]]), [[1, true, 'content.js'], [2, false, 'content.js']]);
});

test('fenêtre : diagnostic de l’onglet actif', () => {
  const ctx = { URL };
  vm.runInNewContext(DIAGNOSE, ctx);
  const { isTracked, diagnose } = ctx;
  const matches = MANIFEST.content_scripts[0].matches;
  assert.equal(isTracked('https://www.netflix.com/watch/1', matches), true);
  assert.equal(isTracked('https://tv.apple.com/fr/show/x', matches), true);
  assert.equal(isTracked('https://www.youtube.com/watch?v=1', matches), false);
  assert.equal(isTracked('http://localhost:4321/', matches), false);
  assert.equal(isTracked('chrome://extensions', matches), false);
  assert.match(diagnose([{ missing: true }]).text, /recharge la page/);
  const top = { top: true, meta: { title: 'Dark' }, videos: [], picked: null, lastSent: 0 };
  assert.match(diagnose([top]).text, /Aucune vidéo/);
  assert.match(diagnose([{ ...top, videos: [{ duration: 90 }] }]).text, /moins de 5 min/);
  assert.match(diagnose([{ ...top, videos: [{ duration: null }] }]).text, /illisible/);
  const playing = { duration: 3000, position: 600, paused: false };
  assert.equal(diagnose([{ ...top, videos: [playing], picked: playing, lastSent: 5 }]).text, '« Dark » suivi · 10 min sur 50 min');
  assert.match(diagnose([{ ...top, meta: null, videos: [playing], picked: playing }]).text, /pas le titre/);
  // Lecteur dans un iframe, titre dans la page.
  const frame = { top: false, meta: null, videos: [playing], picked: { ...playing, paused: true, duration: 4000 }, lastSent: 5 };
  assert.equal(diagnose([top, frame]).text, '« Dark » suivi · 10 min sur 1 h 07 · en pause');
});
