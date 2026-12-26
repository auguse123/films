import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseEpisode, cleanPing, cleanUrl, pickMatch, mergePing, createWatchlog, DONE_AT } from '../watchlog.js';

test('parseEpisode : formats des plateformes', () => {
  assert.deepEqual(parseEpisode('S1:E3'), { season: 1, episode: 3 });
  assert.deepEqual(parseEpisode('S2 E10 Le retour'), { season: 2, episode: 10 });
  assert.deepEqual(parseEpisode('Saison 1, ép. 3 Pilote'), { season: 1, episode: 3 });
  assert.deepEqual(parseEpisode('Season 4, Ep. 12'), { season: 4, episode: 12 });
  assert.deepEqual(parseEpisode('Saison 3 Épisode 7'), { season: 3, episode: 7 });
  assert.equal(parseEpisode('Inception'), null);
  assert.equal(parseEpisode(''), null);
});

test('cleanPing : refuse les envois incomplets, lit l’épisode dans le sous-titre', () => {
  assert.equal(cleanPing(null), null);
  assert.equal(cleanPing({ service: 'inconnu', title: 'X', position: 1, duration: 3000 }), null);
  assert.equal(cleanPing({ service: 'netflix', title: 'X', position: 1, duration: 30 }), null); // pub, aperçu
  assert.equal(cleanPing({ service: 'netflix', title: '  ', position: 1, duration: 3000 }), null);
  const p = cleanPing({ service: 'netflix', title: ' Dark ', episodeTitle: 'S1:E3 Passé et présent', position: 9999, duration: 3000 });
  assert.deepEqual(p, { service: 'netflix', title: 'Dark', season: 1, episode: 3, episodeTitle: 'Passé et présent', url: null, position: 3000, duration: 3000, ended: false });
  assert.equal(cleanPing({ service: 'prime', title: 'Film', season: 2, episode: 4, position: 10, duration: 6000 }).episode, 4);
  const canal = cleanPing({ service: 'canal', title: 'the big bang theory', season: 2, episode: 9, episodeTitle: 'Episode 9 : La triangulation des asperges',
    url: 'https://www.canalplus.com/series/the-big-bang-theory-saison-2/h/40421046_50889', position: 200, duration: 1260 });
  assert.equal(canal.episodeTitle, 'La triangulation des asperges');
  assert.equal(canal.url, 'https://www.canalplus.com/series/the-big-bang-theory-saison-2/h/40421046_50889');
  // Ancienne extension : saison dans le titre, épisode dans l'autre ligne.
  const split = cleanPing({ service: 'canal', title: 'The Big Bang Theory - Saison 2', episodeTitle: 'Episode 9 : La triangulation des asperges', position: 200, duration: 1260 });
  assert.deepEqual([split.title, split.season, split.episode, split.episodeTitle], ['The Big Bang Theory', 2, 9, 'La triangulation des asperges']);
  // Saison sans épisode : pas d'épisode inventé.
  const noEp = cleanPing({ service: 'canal', title: 'the big bang theory', episodeTitle: 'The Big Bang Theory - Saison 2', position: 200, duration: 1260 });
  assert.deepEqual([noEp.season, noEp.episode], [null, null]);
});

test('cleanUrl : https du site de la plateforme seulement, sans paramètres', () => {
  assert.equal(cleanUrl('https://www.netflix.com/watch/80100172?trackId=1#x', 'netflix'), 'https://www.netflix.com/watch/80100172');
  assert.equal(cleanUrl('https://www.primevideo.com/detail/0ABC', 'prime'), 'https://www.primevideo.com/detail/0ABC');
  assert.equal(cleanUrl('http://www.netflix.com/watch/1', 'netflix'), null);
  assert.equal(cleanUrl('https://netflix.com.evil.example/watch/1', 'netflix'), null);
  assert.equal(cleanUrl('https://www.netflix.com/watch/1', 'canal'), null);
  assert.equal(cleanUrl('javascript:alert(1)', 'netflix'), null);
  assert.equal(cleanUrl(undefined, 'netflix'), null);
});

test('pickMatch : titre exact, série si épisode, film si long', () => {
  const results = [
    { media_type: 'movie', id: 1, title: 'Dark', popularity: 5, vote_count: 10 },
    { media_type: 'tv', id: 2, name: 'Dark', popularity: 80, vote_count: 6000 },
    { media_type: 'person', id: 3, name: 'Dark' },
  ];
  assert.equal(pickMatch(results, { title: 'Dark', episode: 1 }).key, 'tv:2');
  assert.equal(pickMatch(results, { title: 'Dark', episode: null, duration: 100 * 60 }).key, 'movie:1');
  assert.equal(pickMatch(results, { title: 'Rien à voir' }), null);
  assert.equal(pickMatch([{ media_type: 'movie', id: 9, title: 'Amélie', original_title: 'Le Fabuleux Destin d’Amélie Poulain' }], { title: 'amelie' }).id, 9);
});

test('mergePing : même épisode = même session, épisode suivant = nouvelle, fini à 90 %', () => {
  const sessions = [];
  const base = { service: 'netflix', title: 'Dark', season: 1, episode: 1, duration: 3000 };
  let n = 0;
  const id = () => `s${++n}`;
  const a = mergePing(sessions, { ...base, position: 100 }, 1000, id);
  mergePing(sessions, { ...base, position: 900 }, 2000, id);
  assert.equal(sessions.length, 1);
  assert.equal(a.maxPosition, 900);
  assert.equal(a.done, false);
  mergePing(sessions, { ...base, position: 3000 * DONE_AT }, 3000, id);
  assert.equal(a.done, true);
  mergePing(sessions, { ...base, position: 2800, url: 'https://www.netflix.com/watch/1' }, 3500, id);
  assert.equal(a.url, 'https://www.netflix.com/watch/1');
  mergePing(sessions, { ...base, position: 2810, url: null }, 3600, id);
  assert.equal(a.url, 'https://www.netflix.com/watch/1', 'envoi du lecteur sans adresse : on garde la précédente');
  mergePing(sessions, { ...base, episode: 2, position: 10 }, 4000, id);
  assert.equal(sessions.length, 2);
  assert.equal(sessions[0].episode, 2);
  // Retour en arrière : reste fini.
  mergePing(sessions, { ...base, position: 50 }, 5000, id);
  assert.equal(a.done, true);
  // Plus de trois heures après : nouvelle session.
  mergePing(sessions, { ...base, position: 50 }, 5000 + 4 * 3600e3, id);
  assert.equal(sessions.length, 3);
});

test('createWatchlog : relie à TMDB une fois, applique et retire', async () => {
  const files = {};
  let searches = 0;
  const wl = createWatchlog({
    tmdbJson: async () => { searches++; return { results: [{ media_type: 'movie', id: 27205, title: 'Inception', poster_path: '/p.jpg', popularity: 50 }] }; },
    readJson: async (f, fb) => files[f] ?? fb,
    writeJson: async (f, v) => { files[f] = JSON.parse(JSON.stringify(v)); },
  });
  const s = await wl.ping({ service: 'netflix', title: 'Inception', position: 60, duration: 8880 }, 1000);
  await wl.ping({ service: 'netflix', title: 'Inception', position: 120, duration: 8880 }, 2000);
  assert.equal(s.key, 'movie:27205');
  assert.equal(searches, 1);
  assert.equal(await wl.ping({ service: 'netflix' }), null);
  assert.equal((await wl.update(s.id, { applied: 'paused' })).applied, 'paused');
  assert.equal(files['watchlog.json'].sessions[0].applied, 'paused');
  assert.deepEqual(await wl.update(s.id, { remove: true }), { removed: true });
  assert.equal((await wl.list()).length, 0);
  assert.equal(await wl.update('nope', {}), null);
});

test('cleanPing : coupure pub de Netflix retirée du titre', () => {
  assert.equal(cleanPing({ service: 'netflix', title: 'Lupin commencera après la pub', position: 10, duration: 3000 }).title, 'Lupin');
  assert.equal(cleanPing({ service: 'netflix', title: 'Le clan reprendra après la pub', position: 10, duration: 3000 }).title, 'Le clan');
});

test('mergePing : épisode connu après coup sur la même page, envoi différé plus ancien', () => {
  const sessions = [];
  let n = 0;
  const id = () => `s${++n}`;
  const url = 'https://www.netflix.com/watch/1';
  const base = { service: 'netflix', title: 'Lupin', season: null, episode: null, duration: 3000, ended: false, url };
  const a = mergePing(sessions, { ...base, position: 100 }, 10_000, id);
  a.key = 'tv:1';
  const b = mergePing(sessions, { ...base, season: 1, episode: 3, position: 200 }, 20_000, id);
  assert.equal(sessions.length, 1);
  assert.equal(b, a);
  assert.deepEqual([a.season, a.episode, a.key], [1, 3, 'tv:1']);
  mergePing(sessions, { ...base, position: 300 }, 30_000, id); // nouvelle coupure pub : pas de session sans épisode
  assert.equal(sessions.length, 1);
  assert.equal(a.position, 300);
  // Envoi gardé par l'extension, plus ancien : ni la position ni la date ne reculent.
  mergePing(sessions, { ...base, season: 1, episode: 3, position: 50 }, 5_000, id);
  assert.deepEqual([a.position, a.updatedAt, a.startedAt, a.maxPosition], [300, 30_000, 5_000, 300]);
  // Ancienne lecture d'un autre titre : rangée à sa date, pas en tête.
  mergePing(sessions, { ...base, title: 'Dark', url: null, position: 50 }, 1_000, id);
  assert.deepEqual(sessions.map((s) => s.title), ['Lupin', 'Dark']);
});
