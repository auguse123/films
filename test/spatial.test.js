import { test } from 'node:test';
import assert from 'node:assert/strict';
import { score, nearest } from '../public/spatial.js';

const box = (left, top, w = 100, h = 100) => ({ left, top, right: left + w, bottom: top + h });
const RIGHT = [1, 0];
const DOWN = [0, 1];

test('score : null derrière ou à côté, plus faible pour le voisin aligné', () => {
  const from = box(0, 0);
  assert.equal(score(from, box(-200, 0), RIGHT), null);
  assert.equal(score(from, box(0, 0), RIGHT), null);
  assert.ok(score(from, box(120, 0), RIGHT) < score(from, box(120, 300), RIGHT));
});

test('nearest : préfère la même ligne à une cible plus proche en diagonale', () => {
  const from = box(0, 0);
  const rects = [box(110, 150), box(300, 0), box(-300, 0)];
  assert.equal(nearest(from, rects, RIGHT), 1);
  assert.equal(nearest(from, rects, DOWN), 0);
  assert.equal(nearest(from, rects, [0, -1]), -1);
});
