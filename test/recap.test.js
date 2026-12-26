import test from 'node:test';
import assert from 'node:assert/strict';
import { recapContext } from '../recap.js';

const show = {
  name: 'Série',
  overview: 'Un professeur devient fabricant de drogue.',
  seasons: [
    { season_number: 0, overview: 'Bonus' },
    { season_number: 1, overview: 'Saison un : les débuts.' },
    { season_number: 2, overview: 'Saison deux : tout bascule (spoiler).' },
    { season_number: 3, overview: 'Saison trois.' },
  ],
};
const eps = (n, k) => Array.from({ length: k }, (_, i) => ({ episode_number: i + 1, name: `É${n}.${i + 1}`, overview: `Résumé ${n}.${i + 1}` }));

test('recapContext : jamais au-delà du dernier épisode vu', () => {
  const { text, last } = recapContext({ show, seasons: { 2: eps(2, 8) }, s: 2, e: 5 });
  assert.match(text, /Saison 1 \(résumé\) : Saison un/);
  assert.match(text, /S2E5 « É2\.5 » : Résumé 2\.5/);
  assert.doesNotMatch(text, /S2E6|spoiler|Saison trois|Bonus/);
  assert.match(text, /Dernier épisode vu : S2E5\./);
  assert.deepEqual(last.map((x) => x.code), ['S2E3', 'S2E4', 'S2E5']);
});

test('recapContext : début de saison, la précédente est détaillée', () => {
  const { text, last } = recapContext({ show, seasons: { 1: eps(1, 4), 2: [{ episode_number: 1, name: 'A', overview: '' }, ...eps(2, 3).slice(1)] }, s: 2, e: 1 });
  assert.match(text, /S1E4 « É1\.4 »/);
  assert.doesNotMatch(text, /Saison 1 \(résumé\)|S2E2/);
  assert.deepEqual(last.map((x) => x.code), ['S1E2', 'S1E3', 'S1E4']); // S2E1 sans résumé : écarté
});

test('recapContext : rien sans résumé', () => {
  assert.equal(recapContext({ show: { name: 'X', seasons: [{ season_number: 1 }] }, seasons: { 1: [{ episode_number: 1, name: 'a', overview: '' }] }, s: 1, e: 1 }).text, '');
});
