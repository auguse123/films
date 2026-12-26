// Saison retrouvée quand Netflix n'affiche que « E5 Le duel ».
import test from 'node:test';
import assert from 'node:assert/strict';
import { splitEpisode, isAdBlock, anchorOf, seasonCandidates, resolveAnchors, seasonOf } from '../episodes.js';
import { createWatchlog } from '../watchlog.js';

const season = (n, names) => ({ season_number: n, episodes: names.map((name, i) => ({ episode_number: i + 1, name, runtime: 58 })) });
const plain = [1, 2, 3, 4, 5, 6].map((i) => `Épisode ${i}`);
const SEASONS = [season(1, plain), season(2, plain), season(3, plain), season(4, ['La corde au cou', 'Sauvages', 'Bonnet noir', 'Dangereuse', 'Le duel', 'La société'])];
const watch = (id) => `https://www.netflix.com/watch/${id}`;

test('splitEpisode, isAdBlock, anchorOf', () => {
  assert.deepEqual(splitEpisode('E5 Le duel'), { epNo: 5, name: 'Le duel' });
  assert.equal(splitEpisode('S1:E3 Titre'), null);
  assert.equal(splitEpisode('Le duel'), null);
  assert.equal(isAdBlock({ service: 'netflix', duration: 898.2 }), true);
  assert.equal(isAdBlock({ service: 'canal', duration: 898.2 }), false);
  assert.equal(anchorOf(watch(80203943), 5), 80203938);
  assert.equal(anchorOf('https://www.canalplus.com/x', 5), null);
});

test('seasonCandidates : le nom tranche, un nom passe-partout non', () => {
  assert.deepEqual(seasonCandidates({ epNo: 5, name: 'Le duel' }, SEASONS), [4]);
  assert.deepEqual(seasonCandidates({ epNo: 5, name: 'Épisode 5' }, SEASONS), [1, 2, 3]);
});

test('resolveAnchors : nom, repère décalé de 1, enchaînement des saisons', () => {
  const list = [
    { epNo: 1, episodeTitle: 'La corde au cou', url: watch(80203939), startedAt: 50, updatedAt: 60 },
    { epNo: 6, episodeTitle: 'Épisode 6', url: watch(80082821), startedAt: 40, updatedAt: 45 },
    { epNo: 5, episodeTitle: 'Épisode 5', url: watch(80082820), startedAt: 35, updatedAt: 39 },
    { epNo: 2, episodeTitle: 'Épisode 2', url: watch(80082818), startedAt: 30, updatedAt: 34 }, // adresse déjà passée au suivant
    { epNo: 1, episodeTitle: 'Épisode 1', url: watch(80082816), startedAt: 20, updatedAt: 29 },
    { epNo: 5, episodeTitle: 'Épisode 5', url: watch(80019124), startedAt: 10, updatedAt: 19 },
  ];
  const anchors = resolveAnchors(list, SEASONS);
  assert.deepEqual(list.map((s) => seasonOf(s, SEASONS, anchors)), [4, 3, 3, 3, 3, 2]);
});

test('resolveAnchors : sans indice, on ne devine pas', () => {
  const s = { epNo: 5, episodeTitle: 'Épisode 5', url: watch(900), startedAt: 1, updatedAt: 2 };
  assert.equal(seasonOf(s, SEASONS, resolveAnchors([s], SEASONS)), null);
});

const tmdbJson = async (path) => {
  if (path === 'search/multi') return { results: [{ media_type: 'tv', id: 7, name: 'Peaky', popularity: 50 }, { media_type: 'movie', id: 9, title: 'Peaky', popularity: 90 }] };
  if (path === 'tv/7') return { seasons: SEASONS };
  return SEASONS.find((s) => path === `tv/7/season/${s.season_number}`);
};
const make = (initial) => {
  const files = { 'watchlog.json': initial };
  return { files, wl: createWatchlog({ tmdbJson, readJson: async (f, d) => files[f] ?? d, writeJson: async (f, v) => { files[f] = v; } }) };
};

test('réparation : lectures anciennes rangées, film coché à tort signalé', async () => {
  const { wl } = make({ matches: {}, sessions: [
    { id: 'a', service: 'netflix', title: 'Peaky', season: null, episode: null, episodeTitle: 'E5 Le duel', url: watch(80203943), key: 'movie:9', media: 'movie', tmdbId: 9, applied: 'done', done: true, position: 890, maxPosition: 890, duration: 898, startedAt: 1, updatedAt: 2 },
    { id: 'b', service: 'netflix', title: 'Peaky', season: null, episode: null, episodeTitle: '', key: null, position: 0, maxPosition: 0, duration: 898, startedAt: 1, updatedAt: 2, url: watch(5) },
  ] });
  const list = await wl.list();
  assert.equal(list.length, 1); // pub seule : masquée
  const [s] = list;
  assert.deepEqual([s.key, s.season, s.episode, s.late, s.was, s.applied], ['tv:7', 4, 5, true, 'movie:9', undefined]);
  assert.deepEqual([s.duration, s.done], [58 * 60, false]); // vraie durée : l'épisode n'est pas fini
  await wl.update('a', { applied: 'paused' });
  assert.equal((await wl.list())[0].late, undefined);
});

test('saison choisie à la main : vaut pour toute la saison, passée et à venir', async () => {
  const { wl } = make(null);
  const ping = (n, at) => wl.ping({ service: 'netflix', title: 'Peaky', episodeTitle: `E${n} Épisode ${n}`, url: watch(500 + n), position: 100, duration: 3400 }, at);
  const a = await ping(2, 1e6);
  const b = await ping(3, 2e6);
  assert.notEqual(a.id, b.id);
  assert.deepEqual([a.season, a.seasons], [null, [1, 2, 3]]);
  await wl.update(b.id, { season: 2 });
  assert.deepEqual((await wl.list()).map((s) => [s.season, s.episode, s.seasons]), [[2, 3, undefined], [2, 2, undefined]]);
  const c = await ping(4, 3e6);
  assert.deepEqual([c.season, c.episode], [2, 4]);
  assert.deepEqual(await wl.ping({ service: 'netflix', title: 'Peaky', position: 5, duration: 898 }, 4e6), { ignored: 'ad' });
});
