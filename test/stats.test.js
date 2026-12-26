import test from 'node:test';
import assert from 'node:assert/strict';
import { yearInReview, journalStats, journalMonths, filmography } from '../public/stats.js';

const at = (iso) => new Date(`${iso}T20:00:00`).getTime();

test('yearInReview : titres vus dans l’année, mois, genres, décennie', () => {
  const entries = [
    { media: 'movie', id: 1, seen: true, seenAt: at('2026-01-10'), genre_ids: [18, 35], release_date: '1994-05-01', rating: 'up' },
    { media: 'movie', id: 2, seen: true, seenAt: at('2026-01-20'), genre_ids: [18], release_date: '1999-01-01' },
    { media: 'tv', id: 3, seen: true, updatedAt: at('2026-03-02'), genre_ids: [35], release_date: '2015-01-01' },
    { media: 'movie', id: 4, seen: true, seenAt: at('2025-12-31'), genre_ids: [27] },
    { media: 'movie', id: 5, watchlist: true, updatedAt: at('2026-02-01'), genre_ids: [27] },
  ];
  const r = yearInReview(entries, 2026, { 18: 'Drame', 35: 'Comédie', 27: 'Horreur' });
  assert.equal(r.total, 3);
  assert.equal(r.films, 2);
  assert.equal(r.series, 1);
  assert.equal(r.loved, 1);
  assert.deepEqual(r.months.slice(0, 4), [2, 0, 1, 0]);
  assert.deepEqual(r.genres.map((g) => [g.name, g.count]), [['Drame', 2], ['Comédie', 2]]);
  assert.deepEqual(r.decade, { decade: 1990, count: 2 });
  assert.deepEqual(r.items.map((e) => e.id), [3, 2, 1]);
  assert.equal(yearInReview([], 2026).decade, null);
});

test('journalStats : moyenne, meilleurs, salle, compagnon', () => {
  const out = journalStats([
    { id: 1, stars: 5, where: 'cinema', with: 'Léa, Tom', seenAt: 3 },
    { id: 2, stars: 4, where: 'home', with: 'léa et Max', seenAt: 2 },
    { id: 3, stars: 2, where: 'cinema', seenAt: 1 },
    { id: 4, with: 'Tom' },
  ]);
  assert.equal(out.avgStars, 3.7);
  assert.deepEqual(out.best.map((e) => e.id), [1, 2]);
  assert.equal(out.theater, 2);
  assert.deepEqual(out.companion, { name: 'Léa', count: 2 });
  assert.equal(journalStats([{ with: 'Ana' }]).companion, null);
});

test('journalMonths : groupes par mois, récents d\'abord', () => {
  const t = (s) => new Date(s).getTime();
  const out = journalMonths([
    { id: 1, seen: true, seenAt: t('2026-03-02T20:00') },
    { id: 2, seen: true, seenAt: t('2026-10-01T20:00') },
    { id: 3, seen: true, seenAt: t('2026-03-20T20:00') },
    { id: 4, seen: false, seenAt: t('2026-03-20T20:00') },
  ]);
  assert.deepEqual(out.map((g) => [g.year, g.month, g.items.map((e) => e.id)]), [[2026, 9, [2]], [2026, 2, [3, 1]]]);
});

test('filmography : sortis, connus, prochain film dispo en priorité', () => {
  const m = (id, o = {}) => ({ id, media: 'movie', release_date: '2000-01-01', vote_count: 500, vote_average: 7, ...o });
  const films = [m(1), m(1), m(2, { vote_average: 9 }), m(3, { vote_average: 8 }), m(4, { release_date: '2030-01-01' }),
    m(5, { vote_count: 10 }), m(6, { vote_count: 10 }), m(7, { media: 'tv' }), m(8, { release_date: '' })];
  const seen = new Set([1, 6]);
  const out = filmography(films, { isSeen: (x) => seen.has(x.id), isAvail: (x) => x.id === 3, today: '2026-10-11' });
  assert.deepEqual([out.total, out.seen, out.next.id, out.nextAvail], [4, 2, 3, true]);
  const none = filmography(films, { isSeen: (x) => seen.has(x.id), today: '2026-10-11' });
  assert.deepEqual([none.next.id, none.nextAvail], [2, false]);
});
