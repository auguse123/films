import { test } from 'node:test';
import assert from 'node:assert/strict';
import { strip, editDistance, matchScore, searchIndex } from '../suggest.js';

test('strip retire accents, casse et ponctuation', () => {
  assert.equal(strip('Amélie'), 'amelie');
  assert.equal(strip(null), '');
});

test('editDistance compte insertions, suppressions et inversions', () => {
  assert.equal(editDistance('inception', 'inception'), 0);
  assert.equal(editDistance('incpetion', 'inception'), 1);
  assert.equal(editDistance('inceptio', 'inception'), 1);
  assert.equal(editDistance('abcdefgh', 'zzzzzzzz', 3), 4);
});

test('matchScore : exact > préfixe > mot > contenu > faute de frappe', () => {
  const exact = matchScore('dune', 'dune').score;
  const prefix = matchScore('dun', 'dune deuxieme partie').score;
  const word = matchScore('deux', 'dune deuxieme partie').score;
  const typo = matchScore('intersteller', 'interstellar');
  assert.ok(exact > prefix && prefix > word && word > typo.score && typo.score > 0);
  assert.equal(typo.typo, true);
  assert.equal(matchScore('xyz', 'interstellar').score, 0);
});

test('searchIndex classe et limite les résultats', () => {
  const entries = [
    { t: 'Interstellar', v: 30000 },
    { t: 'Inception', v: 35000 },
    { t: 'Le Fabuleux Destin d\'Amélie Poulain', o: 'Amélie', v: 9000 },
  ].map((e) => ({ ...e, n: strip(e.t), no: strip(e.o) }));
  assert.deepEqual(searchIndex(entries, 'i'), []);
  assert.equal(searchIndex(entries, 'intersteller')[0].e.t, 'Interstellar');
  assert.equal(searchIndex(entries, 'amelie')[0].e.o, 'Amélie');
  assert.equal(searchIndex(entries, 'in', 1).length, 1);
  assert.equal(searchIndex(entries, 'in')[0].e.t, 'Inception');
});
