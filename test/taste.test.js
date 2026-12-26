import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  weightOf, seedsOf, affinitiesOf, affinityScore, blend, explain, rewatch, rewatchLabel, compatibility, seenByAny, quickScorer, ME,
  starsPatch, thumbPatch, implicitWeight, examplesOf, hasSignal, learn, tasteScore, tasteSummary, diversify, nextToRate, exploreGenres, topGenres,
} from '../public/taste.js';

const film = (id, o = {}) => ({ media: 'movie', id, title: `F${id}`, release_date: '2000-01-01', genre_ids: [18], ...o });
const lib = (...entries) => Object.fromEntries(entries.map((e) => [`movie:${e.id}`, { seen: true, ...e }]));

test('weightOf : étoiles et J’aime / Je n’aime pas', () => {
  assert.equal(weightOf({ stars: 5 }), 2);
  assert.equal(weightOf({ stars: 4.5 }), 1.3);
  assert.equal(weightOf({ stars: 4 }), 1.3);
  assert.equal(weightOf({ rating: 'up' }), 1);
  assert.equal(weightOf({ stars: 3, rating: 'up' }), 1); // coup de cœur Letterboxd
  assert.equal(weightOf({ stars: 3 }), 0);
  assert.equal(weightOf({ stars: 2.5 }), -0.5);
  assert.equal(weightOf({ rating: 'down' }), -1.5);
  assert.equal(weightOf({ seen: true }), 0);
  assert.equal(weightOf(undefined), 0);
});

test('seedsOf : les mieux notés, puis les plus récents ; quelques rejets', () => {
  const l = lib(
    film(1, { stars: 5, seenAt: 1 }), film(2, { rating: 'up', seenAt: 50 }), film(3, { rating: 'up', seenAt: 10 }),
    film(4, { rating: 'down', seenAt: 5 }), film(5, { seenAt: 99 }),
  );
  const { pos, neg } = seedsOf(l, { limit: 2 });
  assert.deepEqual(pos.map((s) => s.id), [1, 2]);
  assert.deepEqual(neg.map((s) => [s.id, s.w]), [[4, -1.5]]);
  assert.equal(pos[0].title, 'F1');
});

test('affinitiesOf / affinityScore : genres, décennies, langue, réalisateurs', () => {
  const l = lib(
    film(1, { genre_ids: [53], release_date: '1995-12-15', rating: 'up' }),
    film(2, { genre_ids: [53], release_date: '1997-01-01', stars: 5 }),
    film(3, { genre_ids: [10749], release_date: '2010-01-01', rating: 'down' }),
  );
  const aff = affinitiesOf(l, { 'movie:1': { original_language: 'en', directors: ['Michael Mann'] } });
  assert.ok(aff.genre[53] > 0 && aff.genre[10749] < 0);
  assert.ok(aff.decade[1990] > 0 && aff.decade[2010] < 0);
  assert.equal(aff.lang.en, 0.25);
  assert.equal(aff.director['Michael Mann'], 0.5);
  const thriller = film(9, { genre_ids: [53], release_date: '1999-01-01', original_language: 'en' });
  const romance = film(10, { genre_ids: [10749], release_date: '2012-01-01' });
  assert.ok(affinityScore(aff, thriller) > affinityScore(aff, romance));
  assert.ok(affinityScore(aff, thriller, ['Michael Mann']) > affinityScore(aff, thriller));
});

// Moi : j'aime Heat (1) ; Léa : adore Zodiac (2), déteste Twilight (3).
const me = { id: ME, name: 'Moi', lib: lib(film(1, { title: 'Heat', rating: 'up', genre_ids: [80] })) };
const lea = { id: 'lea', name: 'Léa', lib: lib(film(2, { title: 'Zodiac', stars: 5, genre_ids: [80] }), film(3, { title: 'Twilight', rating: 'down', genre_ids: [10749] })) };
const recs = {
  'movie:1': [film(10, { genre_ids: [80] }), film(11, { genre_ids: [10749] }), film(2, { genre_ids: [80] }), film(12, { genre_ids: [80] })],
  'movie:2': [film(12, { genre_ids: [80] }), film(13, { genre_ids: [80] })],
  'movie:3': [film(11, { genre_ids: [10749] })],
};

test('blend : seul, les recommandations de mes films aimés', () => {
  const out = blend({ members: [me], recs });
  assert.deepEqual(out.map((x) => x.movie.id), [10, 2, 12, 11]);
  assert.equal(out[0].why[ME], 'Heat');
  assert.equal(explain(out[0], [me]), 'Parce que tu as aimé Heat');
});

test('blend : à deux, plaît aux deux devant plaît à un seul ; vus et rejetés écartés', () => {
  const out = blend({ members: [me, lea], recs });
  const ids = out.map((x) => x.movie.id);
  assert.ok(!ids.includes(2), 'Zodiac : vu par Léa');
  assert.equal(ids[0], 12, 'recommandé par Heat et par Zodiac');
  assert.ok(ids.indexOf(11) > ids.indexOf(10), 'recommandé par Twilight (rejeté par Léa) : pénalisé');
  assert.equal(out[0].per.lea, 1);
  assert.equal(explain(out[0], [me, lea]), 'Pour vous deux : toi pour Heat, Léa pour Zodiac');
  assert.equal(explain({ why: { [ME]: null, lea: 'Zodiac' } }, [me, lea]), 'Parce que Léa a aimé Zodiac');
  // Accept : filtre qualité.
  assert.deepEqual(blend({ members: [me, lea], recs, accept: (m) => m.id !== 12 }).map((x) => x.movie.id).includes(12), false);
});

test('blend : profil sans avis ignoré ; seul un profil vide → rien', () => {
  const vide = { id: 'x', name: 'X', lib: {} };
  assert.deepEqual(blend({ members: [me, vide], recs }).map((x) => x.movie.id), blend({ members: [me], recs }).map((x) => x.movie.id));
  assert.deepEqual(blend({ members: [vide], recs }), []);
});

test('seenByAny : vu ou rejeté par un membre', () => {
  assert.equal(seenByAny([me, lea], 'movie:2'), true);
  assert.equal(seenByAny([me, lea], 'movie:3'), true);
  assert.equal(seenByAny([me], 'movie:2'), false);
});

test('rewatch : aimé par l’un, pas vu par l’autre, rejeté par personne', () => {
  const lea2 = { ...lea, lib: { ...lea.lib, 'movie:5': { ...film(5), seen: true, rating: 'down' } } };
  const me2 = { ...me, lib: { ...me.lib, 'movie:5': { ...film(5), seen: true, rating: 'up' } } };
  const out = rewatch([me2, lea2]);
  assert.deepEqual(out.map((r) => [r.entry.id, r.fans, r.fresh]), [[2, ['lea'], [ME]], [1, [ME], ['lea']]]);
  assert.equal(rewatchLabel(out[0], [me2, lea2]), "Léa l'a aimé, tu ne l'as pas vu");
  assert.equal(rewatchLabel(out[1], [me2, lea2]), "Tu l'as aimé, Léa ne l'a pas vu");
  assert.deepEqual(rewatch([me2]), []);
  const max = { id: 'max', name: 'Max', lib: lib(film(1, { rating: 'up' })) };
  assert.equal(rewatchLabel(rewatch([me, max, lea]).find((r) => r.entry.id === 1), [me, max, lea]), "Toi et Max l'avez aimé, Léa ne l'a pas vu");
});

test('compatibility : avis communs et genres', () => {
  const a = lib(film(1, { rating: 'up', genre_ids: [80] }), film(2, { rating: 'up', genre_ids: [80] }), film(3, { rating: 'down', genre_ids: [10749] }));
  const same = lib(film(1, { stars: 4.5, genre_ids: [80] }), film(2, { rating: 'up', genre_ids: [80] }), film(3, { stars: 1, genre_ids: [10749] }));
  const opposite = lib(film(1, { rating: 'down', genre_ids: [80] }), film(2, { rating: 'down', genre_ids: [80] }), film(3, { rating: 'up', genre_ids: [10749] }));
  const hi = compatibility(a, same);
  const lo = compatibility(a, opposite);
  assert.equal(hi.common, 3);
  assert.ok(hi.pct >= 90, `élevée : ${hi.pct}`);
  assert.ok(lo.pct <= 15, `faible : ${lo.pct}`);
  assert.equal(compatibility(a, {}), null);
});

test('quickScorer : ordonne une sélection selon les affinités du groupe', () => {
  const score = quickScorer([me, lea]);
  assert.ok(score(film(20, { genre_ids: [80] })) > score(film(21, { genre_ids: [10749] })));
  assert.equal(quickScorer([{ id: 'x', lib: {} }])(film(1)), 0);
});

test('starsPatch / thumbPatch : demi-étoiles, pouce cohérent avec la note', () => {
  assert.deepEqual(starsPatch(4.4), { stars: 4.5, rating: 'up', seen: true });
  assert.deepEqual(starsPatch(3), { stars: 3, rating: null, seen: true });
  assert.deepEqual(starsPatch(1.5), { stars: 1.5, rating: 'down', seen: true });
  assert.deepEqual(starsPatch(0), { stars: null, rating: null });
  assert.equal(starsPatch(9).stars, 5);
  // Pouce : un deuxième appui annule ; il garde une note compatible, efface une note contraire.
  assert.deepEqual(thumbPatch({}, 'up'), { rating: 'up', stars: null, seen: true });
  assert.deepEqual(thumbPatch({ stars: 4 }, 'up'), { rating: null, stars: null });
  assert.deepEqual(thumbPatch({ stars: 4 }, 'down'), { rating: 'down', stars: null, seen: true });
  assert.deepEqual(thumbPatch({ stars: 3 }, 'up'), { rating: 'up', stars: null, seen: true });
  assert.deepEqual(thumbPatch({ stars: 2 }, 'down'), { rating: null, stars: null });
});

test('implicitWeight / examplesOf : signaux faibles, notes fortes, oubli progressif', () => {
  assert.equal(implicitWeight({ watchlist: true }), 0.5);
  assert.equal(implicitWeight({}, { opens: 5, trailer: 1 }), 0.61);
  assert.equal(implicitWeight({}, { skips: 2 }), -0.3);
  assert.equal(implicitWeight({ watchlist: true }, { pass: 1 }), -1);
  assert.equal(implicitWeight({ follow: true, watchlist: true }, { watched: 2 }), 1);
  const now = Date.UTC(2026, 9, 20);
  const day = 864e5;
  const ex = examplesOf(
    { 'movie:1': { ...film(1), stars: 3, seen: true, seenAt: now }, 'movie:2': { ...film(2), watchlist: true, updatedAt: now - 60 * day } },
    { 'movie:3': { ...film(3), trailer: 1, at: now }, 'movie:4': { ...film(4), asked: 1, at: now } },
    now,
  );
  const by = Object.fromEntries(ex.map((x) => [x.key, x]));
  assert.deepEqual([by['movie:1'].w, by['movie:1'].c, by['movie:1'].explicit], [0, 1, true]); // note neutre : compte quand même
  assert.equal(by['movie:2'].c, 0.25); // demi-vie 60 jours, confiance moitié
  assert.equal(by['movie:3'].w, 0.25);
  assert.ok(!by['movie:4'], 'passé sans avis : pas un exemple');
  assert.equal(hasSignal({}, { 'movie:3': { trailer: 1 } }), true);
  assert.equal(hasSignal({ 'movie:1': { stars: 2, seen: true } }, {}), false);
});

// Profil : aime Michael Mann et les polars, n'aime pas la romance.
const now = Date.UTC(2026, 9, 20);
const mine = lib(
  film(1, { title: 'Heat', genre_ids: [80, 53], stars: 5, seenAt: now }),
  film(2, { title: 'Collateral', genre_ids: [80, 53], release_date: '2004-08-06', stars: 4.5, seenAt: now }),
  film(3, { title: 'Zodiac', genre_ids: [80, 9648], release_date: '2007-03-02', rating: 'up', seenAt: now }),
  film(4, { title: 'Twilight', genre_ids: [10749], release_date: '2008-11-20', stars: 1, seenAt: now }),
  film(5, { title: 'Notebook', genre_ids: [10749, 18], release_date: '2004-06-25', rating: 'down', seenAt: now }),
);
const feats = {
  'movie:1': { original_language: 'en', directors: ['Michael Mann'], cast: ['Al Pacino', 'Robert De Niro'], keywords: [1, 2] },
  'movie:2': { original_language: 'en', directors: ['Michael Mann'], cast: ['Tom Cruise'], keywords: [1] },
};

test('learn / tasteScore : le profil s’affine, raisons lisibles', () => {
  const prof = learn(mine, { details: feats, now });
  assert.equal(prof.n, 5);
  assert.ok(prof.dims.genre[80] > 0.4 && prof.dims.genre[10749] < -0.4);
  assert.ok(prof.dims.director['Michael Mann'] > 0.8);
  const mann = tasteScore(prof, film(9, { genre_ids: [80] }), { directors: ['Michael Mann'], keywords: [1] });
  const romance = tasteScore(prof, film(10, { genre_ids: [10749] }));
  assert.ok(mann.score > 0.5 && romance.score < 0);
  assert.deepEqual(mann.reason, { dim: 'director', v: 'Michael Mann' });
  assert.deepEqual(tasteScore(prof, film(11, { genre_ids: [80] })).reason, { dim: 'genre', v: 80 });
  assert.equal(romance.reason, null);
  // Un seul avis : rétréci vers 0, pas de raison.
  const one = learn(lib(film(1, { genre_ids: [99], rating: 'up' })));
  assert.ok(one.dims.genre[99] < 0.3);
  assert.equal(tasteScore(one, film(2, { genre_ids: [99] })).reason, null);
  // Un « Pas pour moi » pèse contre le genre.
  const passed = learn({}, { signals: { 'movie:7': { ...film(7, { genre_ids: [27] }), pass: 1, at: now } }, now });
  assert.ok(passed.dims.genre[27] < 0);
});

test('tasteSummary / topGenres / exploreGenres', () => {
  const prof = learn(mine, { details: feats, now });
  const { likes, dislikes } = tasteSummary(prof);
  assert.deepEqual(likes.slice(0, 2).map((x) => [x.dim, x.v]), [['director', 'Michael Mann'], ['genre', '80']]);
  assert.deepEqual(dislikes.map((x) => [x.dim, x.v]), [['genre', '10749']]);
  assert.deepEqual(topGenres(prof, { limit: 2 }), [80, 53]);
  assert.deepEqual(exploreGenres(prof, [80, 10749, 16, 35, 9648]), [16, 35]);
});

test('blend : raisons de contenu, découvertes, « Pas pour moi » écarté', () => {
  const me3 = { id: ME, name: 'Moi', lib: mine, signals: { 'movie:21': { pass: 1 } } };
  const extra = [film(20, { genre_ids: [80] }), film(21, { genre_ids: [80] }), film(22, { genre_ids: [16], _explore: true })];
  const out = blend({ members: [me3], recs: {}, details: { ...feats, 'movie:20': { directors: ['Michael Mann'] } }, extra, now });
  assert.deepEqual(out.map((x) => x.movie.id), [20, 22]);
  const label = (dim, v) => (dim === 'genre' ? { 80: 'Policier' }[v] : v);
  assert.equal(explain(out[0], [me3], label), 'De Michael Mann, que tu aimes');
  assert.equal(out[1].explore, true);
  assert.equal(explain(out[1], [me3], label), 'À découvrir, hors de tes habitudes');
  assert.equal(seenByAny([me3], 'movie:21'), true);
  // Rien noté, juste une envie : déjà des propositions.
  const curious = { id: ME, name: 'Moi', lib: { 'movie:1': { ...film(1), watchlist: true } } };
  assert.deepEqual(blend({ members: [curious], recs: { 'movie:1': [film(30)] } }).map((x) => x.movie.id), [30]);
});

test('diversify : pas trois fois la même chose d’affilée, une découverte régulière', () => {
  const it = (id, g, score, o = {}) => ({ movie: film(id, { genre_ids: [g] }), score, why: {}, ...o });
  const items = [it(1, 80, 1), it(2, 80, 0.99), it(3, 80, 0.98), it(4, 35, 0.9), it(5, 80, 0.97), it(6, 80, 0.96), it(7, 16, 0.5, { explore: true })];
  const out = diversify(items, { every: 6 }).map((x) => x.movie.id);
  assert.equal(out[0], 1);
  assert.ok(out.indexOf(4) < 3, `la comédie remonte : ${out}`);
  assert.equal(out[5], 7);
  assert.equal(out.length, 7);
});

test('nextToRate : connus, dans les genres inconnus, jamais déjà vus ou passés', () => {
  const prof = learn(mine, { details: feats, now });
  const pool = [
    film(1, { vote_count: 30000 }), // vu
    film(40, { genre_ids: [80], vote_count: 20000 }),
    film(41, { genre_ids: [16], vote_count: 20000 }),
    film(42, { genre_ids: [16], vote_count: 40 }),
    film(43, { genre_ids: [35], vote_count: 25000 }),
  ];
  const order = nextToRate(pool, prof, { lib: mine, signals: { 'movie:43': { asked: 1 } } }).map((m) => m.id);
  assert.deepEqual(order, [41, 40, 42]);
});
