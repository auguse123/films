import test from 'node:test';
import assert from 'node:assert/strict';
import { RETURN_AFTER, PENDING_TTL, isDue, isStale, nextEpisode, tickEpisode, allAired, whenText, resumeLink } from '../public/watching.js';

const seasons = [{ season_number: 0, episode_count: 3 }, { season_number: 1, episode_count: 3 }, { season_number: 2, episode_count: 2 }];

test('isDue : 20 min passées ailleurs depuis le clic', () => {
  const now = 1e12;
  assert.equal(isDue({ at: now - 3600e3, away: RETURN_AFTER - 1 }, now), false);
  assert.equal(isDue({ at: now - 3600e3, away: RETURN_AFTER }, now), true);
  // Appli rechargée : on compte depuis le clic.
  assert.equal(isDue({ at: now - RETURN_AFTER, away: 0 }, now, { loaded: true }), true);
  assert.equal(isDue({ at: now - 60e3, away: 0 }, now, { loaded: true }), false);
  assert.equal(isDue({ at: now - PENDING_TTL - 1, away: RETURN_AFTER }, now), false);
  assert.equal(isDue(null, now), false);
});

test('isStale : au-delà de trois jours', () => {
  assert.equal(isStale({ at: 0 }, PENDING_TTL + 1), true);
  assert.equal(isStale({ at: 1 }, PENDING_TTL), false);
});

test('nextEpisode : après le plus loin vu, saison suivante, à jour', () => {
  assert.deepEqual(nextEpisode({}, seasons), { s: 1, e: 1 });
  assert.deepEqual(nextEpisode({ 1: [1, 2] }, seasons), { s: 1, e: 3 });
  assert.deepEqual(nextEpisode({ 1: [3] }, seasons), { s: 2, e: 1 });
  assert.equal(nextEpisode({ 1: [1, 2, 3], 2: [1, 2] }, seasons), 'done');
  // Pas encore diffusé.
  assert.equal(nextEpisode({ 1: [1, 2, 3], 2: [1] }, seasons, { season_number: 2, episode_number: 1 }), 'done');
  assert.equal(nextEpisode({}, []), null);
});

test('tickEpisode : sans doublon, trié, sans toucher l’original', () => {
  const p = { 1: [3, 1] };
  assert.deepEqual(tickEpisode(p, 1, 2), { 1: [1, 2, 3] });
  assert.deepEqual(tickEpisode(p, 1, 1), { 1: [1, 3] });
  assert.deepEqual(tickEpisode(p, 2, 1), { 1: [3, 1], 2: [1] });
  assert.deepEqual(p, { 1: [3, 1] });
});

test('allAired : tous les épisodes diffusés vus', () => {
  assert.equal(allAired({ 1: [1, 2, 3], 2: [1, 2] }, seasons), true);
  assert.equal(allAired({ 1: [1, 2, 3], 2: [1] }, seasons), false);
  assert.equal(allAired({ 1: [1, 2, 3], 2: [1] }, seasons, { season_number: 2, episode_number: 1 }), true);
});

test('resumeLink : page de l’épisode, Netflix à la seconde près, rien si fini', () => {
  assert.equal(resumeLink({ service: 'netflix', url: 'https://www.netflix.com/watch/80100172', position: 612.7, done: false }), 'https://www.netflix.com/watch/80100172?t=612');
  assert.equal(resumeLink({ service: 'netflix', url: 'https://www.netflix.com/watch/80100172', position: 10, done: false }), 'https://www.netflix.com/watch/80100172');
  const canal = 'https://www.canalplus.com/series/the-big-bang-theory-saison-2/h/40421046_50889';
  assert.equal(resumeLink({ service: 'canal', url: canal, position: 200, done: false }), canal);
  assert.equal(resumeLink({ service: 'canal', url: canal, position: 1200, done: true }), null);
  assert.equal(resumeLink({ service: 'canal', position: 200, done: false }), null);
});

test('whenText : aujourd’hui, hier, jour de la semaine', () => {
  const now = new Date(2026, 9, 21, 22, 0).getTime();
  assert.equal(whenText(new Date(2026, 9, 21, 21, 4).getTime(), now), 'à 21h04');
  assert.equal(whenText(new Date(2026, 9, 20, 20, 30).getTime(), now), 'hier à 20h30');
  assert.equal(whenText(new Date(2026, 9, 19, 20, 30).getTime(), now), 'lundi à 20h30');
});

test('mergeSessions : un épisode repris = une ligne, revisionnage à part, pub Netflix retirée du titre', async () => {
  const { mergeSessions } = await import('../public/watching.js');
  const ep = { service: 'canal', key: 'tv:1418', title: 'The Big Bang Theory', season: 2, episode: 9, duration: 1260 };
  const rows = mergeSessions([
    { ...ep, id: 'c', updatedAt: 3000, startedAt: 2900, maxPosition: 1200, done: true, url: 'https://www.canalplus.com/x' },
    { ...ep, id: 'b', updatedAt: 2000, startedAt: 1900, maxPosition: 700, done: false },
    { ...ep, id: 'a', updatedAt: 1000, startedAt: 900, maxPosition: 300, done: false },
    { ...ep, id: 'd', updatedAt: 9000, startedAt: 8900, maxPosition: 100, done: false }, // revu après la fin
    { id: 'n', service: 'netflix', title: 'Lupin commencera après la pub', season: null, episode: null, updatedAt: 500, maxPosition: 10, duration: 3000 },
  ]);
  assert.deepEqual(rows.map((r) => r.ids.join('')), ['d', 'abc', 'n']);
  assert.deepEqual([rows[1].done, rows[1].maxPosition, rows[1].startedAt, rows[1].updatedAt], [true, 1200, 900, 3000]);
  assert.equal(rows[2].title, 'Lupin');
});

test('gapBefore / fillBefore : série prise en route', async () => {
  const { gapBefore, fillBefore } = await import('../public/watching.js');
  const seasons = [{ season_number: 0, episode_count: 3 }, { season_number: 1, episode_count: 17 }, { season_number: 2, episode_count: 23 }];
  const progress = { 1: [1, 2], 2: [9] };
  assert.equal(gapBefore(progress, seasons, 2, 9), 15 + 8);
  assert.equal(gapBefore({ 1: [1, 2] }, seasons, 1, 3), 0);
  const full = fillBefore(progress, seasons, 2, 9);
  assert.equal(full[1].length, 17);
  assert.deepEqual(full[2], [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.equal(gapBefore(full, seasons, 2, 9), 0);
  assert.deepEqual(progress, { 1: [1, 2], 2: [9] }, 'original intact');
});

test('foldAlerts : variantes fusionnées, périmées masquées', async () => {
  const { foldAlerts } = await import('../public/watching.js');
  const now = Date.UTC(2026, 10, 24, 12);
  const list = [
    { id: 'tv:1', type: 'tv', key: 'movie:497', start: now - 86400e3, read: false },
    { id: 'tv:2', type: 'tv', key: 'movie:497', start: now + 3600e3, read: false },
    { id: 'arrival:movie:27205:8', type: 'arrival', key: 'movie:27205', provider: { id: 8, name: 'Netflix' }, read: true },
    { id: 'arrival:movie:27205:1796', type: 'arrival', key: 'movie:27205', provider: { id: 1796, name: 'Netflix Standard with Ads' }, read: false },
    { id: 'leaving:1', type: 'leaving', key: 'movie:423', provider: { id: 1899, name: 'HBO Max' }, until: '2026-10-25', read: false },
    { id: 'leaving:2', type: 'leaving', key: 'movie:424', provider: { id: 1899, name: 'HBO Max' }, until: '2026-12-01', read: false },
  ];
  const out = foldAlerts(list, now);
  assert.deepEqual(out.map((a) => a.id), ['tv:2', 'arrival:movie:27205:8', 'leaving:2']);
  assert.deepEqual(out[1].ids, ['arrival:movie:27205:8', 'arrival:movie:27205:1796']);
  assert.equal(out[1].read, false);
});
