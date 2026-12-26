import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sortItems, SORT_LABELS } from '../public/sorting.js';

const L = [
  { title: 'Élan', release_date: '2020-01-01', vote_average: 7, vote_count: 900, popularity: 5 },
  { title: 'zoo', release_date: '', vote_average: 10, vote_count: 2, popularity: 9, stars: 3 },
  { title: 'Avatar', release_date: '2009-12-18', vote_average: 7.6, vote_count: 30000, popularity: 50, rating: 'down' },
  { title: 'Film 10', release_date: '2026-12-23', vote_average: 8, vote_count: 40, rating: 'up' },
];
const titles = (key) => sortItems(L, key).map((m) => m.title);

test('note : les titres presque pas notés passent après', () => {
  assert.deepEqual(titles('rating'), ['Film 10', 'Avatar', 'Élan', 'zoo']);
});

test('date : sans date toujours à la fin, dans les deux sens', () => {
  assert.deepEqual(titles('new'), ['Film 10', 'Élan', 'Avatar', 'zoo']);
  assert.deepEqual(titles('old'), ['Avatar', 'Élan', 'Film 10', 'zoo']);
});

test('titre sans casse ni accent, popularité, ma note', () => {
  assert.deepEqual(titles('title'), ['Avatar', 'Élan', 'Film 10', 'zoo']);
  assert.equal(titles('popular')[0], 'Avatar');
  assert.deepEqual(titles('mine'), ['zoo', 'Film 10', 'Élan', 'Avatar']);
});

test('clé vide ou inconnue : ordre naturel, et la liste de départ n’est jamais modifiée', () => {
  const before = L.map((m) => m.title);
  for (const key of ['', null, undefined, 'constructor', ...Object.keys(SORT_LABELS)]) sortItems(L, key);
  assert.deepEqual(L.map((m) => m.title), before);
  assert.equal(sortItems(L, ''), L);
  assert.equal(sortItems(L, 'constructor'), L);
});
