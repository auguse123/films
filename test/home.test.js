import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ofTheDay, servicesOf, missingServices, nextInSaga, calendarOf } from '../public/home.js';
import { cleanChart } from '../justwatch.js';

const NOW = Date.UTC(2026, 11, 26, 12);
const DAY = 864e5;

test('ofTheDay : stable dans la journée, change le lendemain, null si vide', () => {
  const l = ['a', 'b', 'c'];
  assert.equal(ofTheDay(l, NOW), ofTheDay(l, NOW + 3600e3));
  assert.notEqual(ofTheDay(l, NOW), ofTheDay(l, NOW + DAY));
  assert.equal(ofTheDay([], NOW), null);
});

test('servicesOf : les variantes avec pub rejoignent le service', () => {
  const s = servicesOf([{ id: 1796, name: 'Netflix Standard with Ads' }, { id: 8, name: 'Netflix' }, { id: 234, name: 'Arte' }]);
  assert.deepEqual(s.map((x) => [x.name, x.ids]), [['Netflix', [1796, 8]], ['Arte', [234]]]);
});

test('missingServices : regardé au moins 3 fois récemment et pas coché', () => {
  const at = (service, days) => ({ service, updatedAt: NOW - days * DAY });
  const sessions = [at('canal', 1), at('canal', 2), at('canal', 3), at('netflix', 1), at('netflix', 1), at('netflix', 1), at('max', 1), at('disney', 90), at('disney', 90), at('disney', 90)];
  const ids = { canal: 381, netflix: 8, max: 1899, disney: 337 };
  assert.deepEqual(missingServices(sessions, ids, [8], { now: NOW }), [{ service: 'canal', id: 381, count: 3 }]);
});

test('nextInSaga : après le dernier vu, sinon le premier manquant, null si finie ou non commencée', () => {
  const parts = [3, 1, 2, 4].map((n) => ({ id: n, release_date: n === 4 ? '2027-05-01' : `200${n}-01-01` }));
  const seen = (...ids) => (p) => ids.includes(p.id);
  const run = (...ids) => nextInSaga(parts, seen(...ids), '2026-12-26');
  assert.deepEqual([run(1).next.id, run(1).seen, run(1).total], [2, 1, 3]);
  assert.equal(run(1, 3).next.id, 2);
  assert.equal(run(1, 2, 3), null);
  assert.equal(run(), null);
});

test('calendarOf : épisodes et sorties groupés par jour, passé et lointain écartés', () => {
  const g = calendarOf({
    today: '2026-12-26',
    shows: [
      { entry: { title: 'B' }, next: { air_date: '2026-12-28', season_number: 2, episode_number: 3, name: 'X' } },
      { entry: { title: 'Vieux' }, next: { air_date: '2026-12-01', season_number: 1, episode_number: 1 } },
      { entry: { title: 'Rien' }, next: null },
    ],
    films: [{ title: 'A', release_date: '2026-12-28' }, { title: 'Loin', release_date: '2028-01-01' }],
  });
  assert.deepEqual(g.map((d) => [d.date, d.items.map((x) => x.entry.title)]), [['2026-12-28', ['A', 'B']]]);
});

test('cleanChart : sans identifiant TMDB écarté, rangs resserrés, 10 au plus', () => {
  const edge = (id) => ({ node: { content: { externalIds: { tmdbId: id } } }, streamingChartInfo: { daysInTop10: 2 } });
  assert.deepEqual(cleanChart([edge('5'), edge(null), edge('7')]).map((x) => [x.id, x.rank]), [[5, 1], [7, 2]]);
  assert.equal(cleanChart(Array.from({ length: 14 }, (_, i) => edge(String(i + 1)))).length, 10);
});

test('tonightOnTv : en cours ou en soirée, chaînes gratuites, par heure', async () => {
  const { tonightOnTv } = await import('../public/home.js');
  const at = (h, d = 26) => new Date(2026, 11, d, h).getTime();
  const film = (id, start, free = true) => ({ id, airings: [{ start, stop: start + 2 * 3600e3, free, channel: { name: 'TMC' } }] });
  const list = tonightOnTv([film('tard', at(22)), film('soir', at(21)), film('aprem', at(17)), film('fini', at(9)), film('payant', at(21), false), film('demain', at(21, 27)), film('encours', at(14))], at(15));
  assert.deepEqual(list.map((m) => m.id), ['encours', 'soir', 'tard']);
});

test('watchYear : heures, service et série dominants ; null sous une heure', async () => {
  const { watchYear } = await import('../public/stats.js');
  const updatedAt = new Date(2026, 5, 1).getTime();
  const s = (service, title, max, more = {}) => ({ service, title, maxPosition: max, duration: 3600, updatedAt, ...more });
  const y = watchYear([s('netflix', 'A', 3600, { episode: 1 }), s('netflix', 'A', 3600, { epNo: 2 }), s('netflix', 'A', 0.5 * 3600, { epNo: 2 }), s('canal', 'Film', 3600), s('canal', 'Bref', 20)], 2026);
  assert.deepEqual([y.hours, y.episodes, y.service, y.serviceHours, y.show, y.showCount], [4, 2, 'netflix', 3, 'A', 2]);
  assert.equal(watchYear([s('canal', 'Film', 1200)], 2026), null);
});
