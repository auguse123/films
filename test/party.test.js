import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newCode, commonProviders, playable, matchesOf, publicState } from '../party.js';

test('newCode : 5 caractères sans ambiguïtés (pas de O, 0, I, 1)', () => {
  let i = 0;
  const code = newCode(() => (i++ % 10) / 10);
  assert.match(code, /^[A-HJ-NP-Z2-9]{5}$/);
  for (let n = 0; n < 50; n++) assert.doesNotMatch(newCode(), /[O0I1]/);
});

test('commonProviders : intersection des plateformes', () => {
  assert.deepEqual(commonProviders({}), []);
  assert.deepEqual(commonProviders({ a: { providers: [8, 119, 381] }, b: { providers: [381, 8] } }), [8, 381]);
  assert.deepEqual(commonProviders({ a: { providers: [8] }, b: {} }), []);
});

const party = () => ({
  code: 'ABCDE',
  host: 'a',
  createdAt: 1,
  members: { a: { providers: [8, 381] }, b: { providers: [8] } },
  deck: [{ key: 'movie:1', providers: [8] }, { key: 'movie:2', providers: [381] }, { key: 'movie:3', providers: [8] }],
  votes: { a: { 'movie:1': true, 'movie:2': true, 'movie:3': false }, b: { 'movie:1': true, 'movie:2': true } },
});

test('playable : au moins une plateforme commune', () => {
  assert.equal(playable({ providers: [381] }, [8]), false);
  assert.equal(playable({ providers: [381, 8] }, [8]), true);
});

test('matchesOf : vote positif de tous, titre regardable par tous', () => {
  assert.deepEqual(matchesOf(party()).map((m) => m.key), ['movie:1']);
  const solo = { ...party(), members: { a: { providers: [8] } } };
  assert.deepEqual(matchesOf(solo), []);
});

test('publicState : membres, votes comptés, plateformes communes, accords', () => {
  const s = publicState(party());
  assert.deepEqual(s.members, [{ name: 'a', providers: [8, 381], voted: 3 }, { name: 'b', providers: [8], voted: 2 }]);
  assert.deepEqual(s.common, [8]);
  assert.deepEqual(s.matches, ['movie:1']);
});
