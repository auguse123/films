import test from 'node:test';
import assert from 'node:assert/strict';
import { pickSections } from '../behind.js';
import { pickSoundtrack } from '../music.js';

const P = (n) => `Paragraphe ${n} assez long pour être gardé dans les coulisses du film.`;

test('pickSections : sections utiles, sous-sections fondues, palmarès écarté', () => {
  const text = [
    'Intro sans titre qui ne compte pas dans les sections.',
    '== Synopsis ==', P(1),
    '== Production ==',
    '=== Genèse ===', P(2),
    '==== Pressions ====', P(3),
    '=== Tournage ===', P(4),
    '== Accueil ==',
    '=== Critique ===', P(5),
    '=== Distinctions ===', P(6),
    '==== Oscars ====', P(7),
    '=== Box-office ===', P(8),
    '== Notes et références ==', P(9),
  ].join('\n');
  const out = pickSections(text);
  assert.deepEqual(out.map((s) => s.title), ['Production', 'Accueil']);
  assert.deepEqual(out[0].blocks, [{ heading: 'Genèse', paras: [P(2), P(3)] }, { heading: 'Tournage', paras: [P(4)] }]);
  assert.deepEqual(out[1].blocks.map((b) => b.heading), ['Critique', 'Box-office']);
  assert.equal(out[0].more, false);
});

test('pickSections : coupe longue, au mot près', () => {
  const long = 'mot '.repeat(400).trim();
  const [s] = pickSections(`== Tournage ==\n${long}\n${P(2)}`, { maxChars: 500 });
  assert.ok(s.more);
  assert.equal(s.blocks[0].paras.length, 1);
  assert.ok(s.blocks[0].paras[0].endsWith('mot…'));
  assert.ok(s.blocks[0].paras[0].length <= 501);
  assert.deepEqual(pickSections(''), []);
});

const al = (id, title, artist, record_type = 'album', nb_tracks = 12) => ({ id, title, artist: { name: artist }, record_type, nb_tracks });

test('pickSoundtrack : album du compositeur, pas les suites ni les reprises', () => {
  const albums = [
    al(1, 'The Godfather Part III (Original Motion Picture Soundtrack)', 'Carmine Coppola'),
    al(2, 'The Godfather Waltz (Piano Version)', 'Kim Bo', 'single', 1),
    al(3, 'The Godfather (Music From The Original Motion Picture Soundtrack)', 'Nino Rota'),
  ];
  assert.equal(pickSoundtrack(albums, { titles: ['The Godfather', 'Le Parrain'], composers: ['Nino Rota'] })?.id, 3);
  // Compositeur connu mais absent des résultats : rien plutôt qu'un mauvais album.
  assert.equal(pickSoundtrack([al(4, 'Ludovico Einaudi - Selected Works including music from the movie "Intouchables"', 'Mel Ashton')], { titles: ['Intouchables'], composers: ['Ludovico Einaudi'] }), null);
  // Sans compositeur : titre en tête + mention « soundtrack ».
  assert.equal(pickSoundtrack([al(5, 'Pulp Fiction', 'Alex Reece', 'single', 1), al(6, 'Pulp Fiction (Music From The Motion Picture)', 'Various Artists')], { titles: ['Pulp Fiction'] })?.id, 6);
  assert.equal(pickSoundtrack([al(7, 'Stranger Things, Vol. 1 (A Netflix Original Series Soundtrack)', 'Kyle Dixon & Michael Stein')], { titles: ['Stranger Things'], composers: ['Kyle Dixon'] })?.id, 7);
  assert.equal(pickSoundtrack(), null);
});

test('pickSections : renvois « (en) » vers les autres Wikipédia retirés', () => {
  const [s] = pickSections('== Production ==\nLe film est produit par Mary Parent (en) et Cale Boyter (en), pour Legendary Pictures.');
  assert.equal(s.blocks[0].paras[0], 'Le film est produit par Mary Parent et Cale Boyter, pour Legendary Pictures.');
});
