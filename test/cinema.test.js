import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addMonths, windowOf, frenchTheatrical, mediaWindows, parseRuntime, endAt, toIcs, cardAccepts, sortByCard, tonightParams, tonightOrder, tonightFits, toIcsMany, bingePlan, festivalParams, festivalSchedule, anniversaries, pickKeywords, similarMix } from '../public/cinema.js';

test('addMonths borne le jour à la fin du mois', () => {
  assert.equal(addMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(addMonths('2025-11-15', 15), '2027-02-15');
  assert.equal(addMonths('2026-03-10', 0), '2026-03-10');
});

test('windowOf : Canal+ 6 mois, Netflix 15, gratuit 22, autre 36', () => {
  assert.equal(windowOf(381).months, 6);
  assert.equal(windowOf(8).months, 15);
  assert.equal(windowOf(1899).months, 17);
  assert.equal(windowOf(234, true).months, 22);
  assert.equal(windowOf(350).months, 36);
  assert.equal(windowOf(1796, false, 'Netflix Standard with Ads').months, 15);
  assert.equal(windowOf(582, false, 'Paramount Plus Premium').months, 17);
  assert.equal(windowOf(-1, true, 'France.tv').months, 22);
  assert.equal(windowOf(300, true, 'Pluto TV'), null);
});

test('frenchTheatrical prend la sortie salles FR la plus ancienne', () => {
  const rd = { results: [
    { iso_3166_1: 'US', release_dates: [{ type: 3, release_date: '2026-01-01T00:00:00.000Z' }] },
    { iso_3166_1: 'FR', release_dates: [{ type: 4, release_date: '2026-05-01T00:00:00.000Z' }, { type: 3, release_date: '2026-02-11T00:00:00.000Z' }] },
  ] };
  assert.equal(frenchTheatrical(rd), '2026-02-11');
  assert.equal(frenchTheatrical({ results: [] }), null);
});

test('mediaWindows : fenêtres triées, ouvertes ou non, regroupées par délai', () => {
  const services = [{ id: 8, name: 'Netflix' }, { id: 381, name: 'Canal+' }, { id: 531, name: 'Paramount Plus' }, { id: 1899, name: 'HBO Max' }];
  const rows = mediaWindows('2026-02-11', services, '2026-10-11');
  assert.deepEqual(rows.map((r) => [r.id, r.date, r.open]), [
    ['vod', '2026-06-11', true], ['canal', '2026-08-11', true], ['netflix', '2027-05-11', false], ['svod17', '2027-07-11', false],
  ]);
  assert.equal(rows[3].label, 'Paramount Plus, HBO Max');
  const dup = mediaWindows('2026-02-11', [{ id: 8, name: 'Netflix' }, { id: 1796, name: 'Netflix Standard with Ads' }, { id: 300, name: 'Pluto TV', free: true }], '2026-10-11');
  assert.deepEqual(dup.map((r) => [r.id, r.label]), [['vod', 'Location et achat (VOD)'], ['netflix', 'Netflix']]);
  assert.deepEqual(mediaWindows('2020-01-01', services, '2026-10-11'), []);
  assert.deepEqual(mediaWindows('2027-01-01', services, '2026-10-11'), []);
  assert.deepEqual(mediaWindows(null, services, '2026-10-11'), []);
});

test('parseRuntime et endAt', () => {
  assert.equal(parseRuntime('1h 52min'), 112);
  assert.equal(parseRuntime('2h'), 120);
  assert.equal(parseRuntime('95 min'), 95);
  assert.equal(parseRuntime(''), 0);
  assert.equal(endAt(new Date(2026, 9, 11, 20, 30), 112), '22h22');
  assert.equal(endAt(new Date(2026, 9, 11, 23, 0), 75), '0h15');
});

test('toIcs : évènement valide, échappé, replié, rappel 1 h avant', () => {
  const ics = toIcs({ title: 'Dune, deuxième partie', start: new Date('2026-10-11T18:00:00Z'), minutes: 166, location: 'UGC Ciné Cité; Lyon', now: new Date('2026-10-11T10:00:00Z'), description: 'x'.repeat(120) });
  assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
  assert.match(ics, /DTSTART:20261011T180000Z\r\n/);
  assert.match(ics, /DTEND:20261011T204600Z\r\n/);
  assert.match(ics, /SUMMARY:Dune\\, deuxième partie\r\n/);
  assert.match(ics, /LOCATION:UGC Ciné Cité\\; Lyon\r\n/);
  assert.match(ics, /TRIGGER:-PT1H/);
  assert.ok(ics.split('\r\n').every((l) => new TextEncoder().encode(l).length <= 75));
  assert.match(ics, /END:VCALENDAR\r\n$/);
});

test('cartes illimitées : reconnaissance et tri', () => {
  assert.ok(cardAccepts('ugc', 'mk2 Bibliothèque'));
  assert.ok(cardAccepts('pathe', 'Pathé Bellecour'));
  assert.ok(cardAccepts('pathe', 'Gaumont Pathé Opéra'));
  assert.ok(!cardAccepts('ugc', 'Comoedia'));
  assert.ok(!cardAccepts(null, 'UGC Astoria'));
  const list = [{ name: 'Comoedia' }, { name: 'UGC Astoria' }, { name: 'Lumière Terreaux' }, { name: 'UGC Confluence' }];
  assert.deepEqual(sortByCard(list, 'ugc').map((x) => x.name), ['UGC Astoria', 'UGC Confluence', 'Comoedia', 'Lumière Terreaux']);
  assert.equal(sortByCard(list, null), list);
});

test('toIcs encode l\'URL de réservation', () => {
  const ics = toIcs({ title: 'X', start: new Date(Date.UTC(2026, 9, 11, 18)), url: 'https://ex.com/t?code=Accès PMR; VF' });
  assert.match(ics, /URL:https:\/\/ex\.com\/t\?code=Acc%C3%A8s%20PMR;%20VF/);
});

test('tonightParams : durée, envie, compagnie, services', () => {
  const p = tonightParams({ duration: '100', mood: 'rire', who: 'famille' }, [8, 381, -2]);
  assert.equal(p['with_runtime.lte'], '100');
  assert.equal(p.with_genres, '35');
  assert.equal(p.without_genres, '27,53,80,10752');
  assert.equal(p.with_watch_providers, '8|381');
  const s = tonightParams({ mood: '', who: 'famille' });
  assert.equal(s.with_genres, '10751|16|12');
  assert.equal(s['with_runtime.lte'], undefined);
  assert.equal(s.with_watch_providers, undefined);
  // L'envie prime sur l'exclusion : « Frissonner » à deux garde l'horreur.
  assert.equal(tonightParams({ mood: 'frisson', who: 'deux' }).without_genres, '10751,16');
});

test('tonightOrder : sans hasard, la meilleure note d\'abord', () => {
  const list = [{ id: 1, vote_average: 7, vote_count: 1000 }, { id: 2, vote_average: 8.2, vote_count: 1000 }, { id: 3, vote_average: 7.5, vote_count: 1000 }];
  assert.deepEqual(tonightOrder(list, () => 0).map((m) => m.id), [2, 3, 1]);
});

test('tonightOrder : les goûts des spectateurs départagent', () => {
  const list = [{ id: 1, vote_average: 7.6, vote_count: 1000 }, { id: 2, vote_average: 7.8, vote_count: 1000 }];
  assert.deepEqual(tonightOrder(list, () => 0, (m) => (m.id === 1 ? 0.9 : 0.2)).map((m) => m.id), [1, 2]);
});

test('tonightFits : envie parmi les deux genres principaux, durée réelle contrôlée', () => {
  const scarface = { genre_ids: [28, 80, 18] };
  const drame = { genre_ids: [18, 10749] };
  assert.equal(tonightFits(scarface, { mood: 'emotion' }), false);
  assert.equal(tonightFits(drame, { mood: 'emotion' }), true);
  assert.equal(tonightFits(scarface, { mood: '' }), true);
  assert.equal(tonightFits(drame, { mood: 'emotion', duration: '125' }, 170), false);
  assert.equal(tonightFits(drame, { mood: 'emotion', duration: '125' }, 129), true);
  assert.equal(tonightFits(drame, { duration: '125' }, 0), true);
});

test('toIcsMany : un calendrier, plusieurs évènements', () => {
  const ics = toIcsMany([
    { title: 'A', start: new Date('2026-10-12T19:00:00Z'), minutes: 90 },
    { title: 'B', start: new Date('2026-10-13T19:00:00Z'), minutes: 100 },
  ], new Date('2026-10-11T10:00:00Z'));
  assert.equal(ics.match(/BEGIN:VCALENDAR/g).length, 1);
  assert.equal(ics.match(/BEGIN:VEVENT/g).length, 2);
  assert.match(ics, /DTEND:20261013T204000Z/);
  assert.ok(ics.endsWith('END:VCALENDAR\r\n'));
});

test('bingePlan : soirs nécessaires, dernier soir, heures', () => {
  assert.deepEqual(bingePlan(9, 2, '2026-10-30', 50), { nights: 5, end: '2026-11-03', hours: 8 });
  assert.deepEqual(bingePlan(1, 3, '2026-10-11'), { nights: 1, end: '2026-10-11', hours: 0 });
  assert.equal(bingePlan(0, 2, '2026-10-11'), null);
});

test('festivalParams : thème, services, page', () => {
  const p = festivalParams('coree', [8, 0, 337], 'FR', 2);
  assert.equal(p.with_original_language, 'ko');
  assert.equal(p.with_watch_providers, '8|337');
  assert.equal(p.page, '2');
  assert.equal(festivalParams('inconnu').with_original_language, 'fr');
  assert.equal(festivalParams('noir').with_watch_providers, undefined);
});

test('festivalSchedule : un film par soir, ordre chronologique', () => {
  const out = festivalSchedule([{ id: 1, release_date: '1999-01-01' }, { id: 2, release_date: '1960-05-01' }, { id: 3 }], '2026-10-31', '20:30');
  assert.deepEqual(out.map((x) => [x.film.id, x.day]), [[2, '2026-10-31'], [1, '2026-11-01'], [3, '2026-11-02']]);
  assert.equal(out[0].start.getHours(), 20);
  assert.equal(out[0].start.getMinutes(), 30);
});

test('anniversaries : même jour N ans plus tôt, 29 février', () => {
  assert.deepEqual(anniversaries('2026-10-11', [10, 50]), [{ years: 10, date: '2016-10-11' }, { years: 50, date: '1976-10-11' }]);
  assert.deepEqual(anniversaries('2028-02-29', [4, 10]), [{ years: 4, date: '2024-02-29' }, { years: 10, date: '2018-02-28' }]);
});

test('pickKeywords écarte les mots-clés génériques', () => {
  const list = [{ id: 1, name: 'based on novel or book' }, { id: 2, name: 'mafia' }, { id: 3, name: 'duringcreditsstinger' }, { id: 4, name: '1970s' }, { id: 5, name: 'organized crime' }, { id: 6, name: 'loss of loved one' }, { id: 7, name: 'los angeles, california' }];
  assert.deepEqual(pickKeywords(list).map((k) => k.id), [2, 5]);
  assert.deepEqual(pickKeywords(list, 1).map((k) => k.id), [2]);
});

test('similarMix : communs en tête, alternance, mots-clés isolés en fin, exclusions, vus en complément', () => {
  const t = (id, vote_count = 0) => ({ id, media: 'movie', vote_count });
  const recos = [t(1), t(2), t(3), t(4)];
  const kw = [[t(3), t(10, 50), t(11, 900)], [t(10, 50), t(12, 10)], [t(10, 50)]];
  const ids = (xs) => xs.map((m) => m.id);
  assert.deepEqual(ids(similarMix(recos, kw, { min: 0 })), [3, 1, 10, 2, 4]);
  assert.deepEqual(ids(similarMix(recos, kw, { min: 7 })), [3, 1, 10, 2, 4, 11, 12]);
  const out = similarMix(recos, kw, { isOut: (m) => m.id === 2, isSeen: (m) => m.id === 1 || m.id === 4, min: 0 });
  assert.deepEqual(ids(out), [3, 10]);
  assert.deepEqual(ids(similarMix(recos, kw, { isSeen: (m) => m.id === 1, min: 7 })), [3, 10, 2, 4, 1, 11, 12]);
  assert.deepEqual(ids(similarMix(recos, [], { max: 2 })), [1, 2]);
  const g = (id, genre_ids) => ({ id, media: 'movie', genre_ids });
  const far = [g(1, [18, 80]), g(2, [10751, 16, 18]), g(3, [80, 18, 28]), g(4, [28, 80])];
  assert.deepEqual(ids(similarMix(far, [], { genres: [18, 80], min: 0 })), [1, 3, 4]);
  assert.deepEqual(ids(similarMix(far, [], { genres: [18, 80], min: 4 })), [1, 3, 4, 2]);
  assert.deepEqual(ids(similarMix(far, [], { genres: [], min: 0 })), [1, 2, 3, 4]);
});
