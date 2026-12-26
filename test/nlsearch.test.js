import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRules, normalizeLlm, mergeIntents, intentToValues, emptyIntent } from '../nlsearch.js';

test('parseRules : genre, langue, décennie, durée', () => {
  const { intent, signals } = parseRules('un thriller coréen des années 90 de moins de 2h');
  assert.deepEqual(intent.genres, ['thriller']);
  assert.equal(intent.language, 'ko');
  assert.equal(intent.yearFrom, 1990);
  assert.equal(intent.yearTo, 1999);
  assert.equal(intent.maxRuntime, 120);
  assert.ok(signals >= 3);
});

test('parseRules : série, titre de référence, plateforme', () => {
  const { intent } = parseRules('série comme Dark sur Netflix');
  assert.equal(intent.media, 'tv');
  assert.equal(intent.similarTo, 'Dark');
  assert.deepEqual(intent.platforms, [{ id: 8, name: 'Netflix' }]);
});

test('parseRules : exclusion et personne', () => {
  const { intent } = parseRules('comédie sans horreur avec Louis de Funès');
  assert.deepEqual(intent.genres, ['comedie']);
  assert.deepEqual(intent.excludeGenres, ['horreur']);
  assert.deepEqual(intent.people, [{ name: 'Louis de Funès', role: 'act' }]);
});

test('normalizeLlm : rejette les valeurs invalides', () => {
  const out = normalizeLlm({ media: 'book', genres: ['Science-Fiction', 'inconnu'], year_from: 1800, min_rating: 42, sort: 'random', platforms: ['netflix'] });
  assert.equal(out.media, null);
  assert.deepEqual(out.genres, ['sf']);
  assert.equal(out.yearFrom, null);
  assert.equal(out.minRating, null);
  assert.equal(out.sort, null);
  assert.deepEqual(out.platforms.map((p) => p.id), [8]);
  assert.deepEqual(normalizeLlm('texte'), emptyIntent());
});

test('mergeIntents : le LLM complète les règles', () => {
  const rules = { ...emptyIntent(), genres: ['thriller'], language: 'ko' };
  const llm = { ...emptyIntent(), yearFrom: 2000 };
  const out = mergeIntents(rules, llm);
  assert.deepEqual(out.genres, ['thriller']);
  assert.equal(out.language, 'ko');
  assert.equal(out.yearFrom, 2000);
});

test('intentToValues : filtres TMDB et puces', () => {
  const { values, chips } = intentToValues(parseRules('un thriller coréen des années 90').intent);
  assert.deepEqual(values.genres, [53]);
  assert.equal(values.language, 'ko');
  assert.deepEqual(values.years, { from: '1990', to: '1999' });
  assert.ok(chips.includes('Thriller'));
  const excl = intentToValues(parseRules('comédie sans horreur').intent).values.excludeGenres;
  assert.ok(excl.includes(27));
});

test('nombres écrits en lettres', () => {
  let { intent, signals } = parseRules('thriller coréens années deux mille moins de deux heures');
  assert.deepEqual([intent.yearFrom, intent.yearTo, intent.maxRuntime, intent.language], [2000, 2009, 120, 'ko']);
  assert.ok(signals >= 4);
  ({ intent } = parseRules("une comédie des années quatre-vingt-dix de moins d'une heure et demie"));
  assert.deepEqual([intent.yearFrom, intent.yearTo, intent.maxRuntime], [1990, 1999, 100]);
  ({ intent } = parseRules('un drame de moins de 2 heures'));
  assert.equal(intent.maxRuntime, 120);
});
