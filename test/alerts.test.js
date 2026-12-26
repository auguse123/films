import { test } from 'node:test';
import assert from 'node:assert/strict';
import { watchedEntries, diffAlerts, personTitles, diffPerson } from '../alerts.js';

test('watchedEntries : à voir non vus et séries suivies', () => {
  const lib = {
    'movie:1': { media: 'movie', watchlist: true },
    'movie:2': { media: 'movie', watchlist: true, seen: true },
    'tv:3': { media: 'tv', follow: true },
    'tv:4': { media: 'tv', progress: { 1: [1] } },
    'tv:5': { media: 'tv', seen: true },
  };
  assert.deepEqual(watchedEntries(lib).map((e) => e.key), ['movie:1', 'tv:3', 'tv:4']);
  assert.deepEqual(watchedEntries(null), []);
});

const now = Date.UTC(2026, 9, 11);
const entry = { key: 'movie:1', media: 'movie', id: 1, title: 'Film' };

test('diffAlerts : arrivée seulement si un état précédent existe', () => {
  const mine = [{ id: 8, name: 'Netflix' }];
  assert.deepEqual(diffAlerts({ entry, prev: null, mine, now }), []);
  const out = diffAlerts({ entry, prev: { mine: [] }, mine, now });
  assert.equal(out.length, 1);
  assert.equal(out[0].type, 'arrival');
  assert.equal(out[0].id, 'arrival:movie:1:8');
  assert.deepEqual(diffAlerts({ entry, prev: { mine: [8] }, mine, now }), []);
});

test('diffAlerts : départ dans les 14 jours', () => {
  const leaving = [{ id: 8, name: 'Netflix', until: '2026-10-20' }, { id: 119, name: 'Prime', until: '2026-12-31' }, { id: 381, name: 'Canal+', until: '2026-10-01' }];
  const out = diffAlerts({ entry, prev: null, mine: [], leaving, now });
  assert.deepEqual(out.map((a) => a.provider.id), [8]);
  assert.equal(out[0].type, 'leaving');
});

test('diffAlerts : nouvelle saison, sinon nouvel épisode pour une série suivie', () => {
  const tv = { key: 'tv:9', media: 'tv', id: 9, title: 'Série', follow: true };
  const season = diffAlerts({ entry: tv, prev: { mine: [], seasons: 2, lastEpisode: 10 }, mine: [], show: { seasons: 3, lastEpisode: { id: 11 } }, now });
  assert.deepEqual(season.map((a) => [a.type, a.season]), [['season', 3]]);
  const ep = diffAlerts({ entry: tv, prev: { mine: [], seasons: 3, lastEpisode: 10 }, mine: [], show: { seasons: 3, lastEpisode: { id: 11, season_number: 3, episode_number: 4 } }, now });
  assert.deepEqual(ep.map((a) => [a.type, a.episode]), [['episode', 4]]);
  const first = diffAlerts({ entry: tv, prev: { mine: [] }, mine: [], show: { seasons: 3 }, now });
  assert.deepEqual(first, []);
});

test('personTitles : filmographie par métier, sans talk-shows ni propre rôle', () => {
  const credits = {
    cast: [
      { media_type: 'movie', id: 1, title: 'Film', character: 'Paul', release_date: '2026-11-01' },
      { media_type: 'tv', id: 2, name: 'Talk', character: 'Self', genre_ids: [10767] },
      { media_type: 'movie', id: 3, title: 'Doc', character: 'Himself' },
    ],
    crew: [
      { media_type: 'movie', id: 4, title: 'Réalisé', job: 'Director', department: 'Directing' },
      { media_type: 'movie', id: 4, title: 'Réalisé', job: 'Writer', department: 'Writing' },
    ],
  };
  assert.deepEqual(personTitles(credits, 'act').map((t) => t.key), ['movie:1']);
  assert.deepEqual(personTitles(credits, 'dir').map((t) => t.key), ['movie:4']);
  assert.deepEqual(personTitles(credits).map((t) => t.key), ['movie:1', 'movie:4']);
});

test('diffPerson : nouveau projet, sortie en salle, arrivée sur un abo', () => {
  const person = { id: 7, name: 'Denis Villeneuve' };
  const titles = [
    { key: 'movie:1', media: 'movie', id: 1, title: 'Nouveau', date: '' },
    { key: 'movie:2', media: 'movie', id: 2, title: 'Ancien', date: '2001-01-01' },
    { key: 'movie:3', media: 'movie', id: 3, title: 'En salle', date: '2026-10-08' },
  ];
  assert.deepEqual(diffPerson({ person, titles, prev: null, now }), []);
  const prev = { known: ['movie:3'], mine: { 'movie:3': [] } };
  const out = diffPerson({ person, titles, prev, now, cinema: { 'movie:3': '2026-10-08' }, mine: { 'movie:3': [{ id: 8, name: 'Netflix' }] } });
  assert.deepEqual(out.map((a) => [a.type, a.tmdbId]), [['announce', 1], ['cinema', 3], ['arrival', 3]]);
  assert.deepEqual(out[0].person, { id: 7, name: 'Denis Villeneuve' });
  assert.equal(out[2].id, 'arrival:movie:3:8');
  // Sortie trop ancienne ou future : pas d'alerte salle.
  assert.deepEqual(diffPerson({ person, titles: [titles[2]], prev: { known: ['movie:3'] }, now, cinema: { 'movie:3': '2026-09-01' } }), []);
  assert.deepEqual(diffPerson({ person, titles: [titles[2]], prev: { known: ['movie:3'] }, now, cinema: { 'movie:3': '2026-10-20' } }), []);
});
