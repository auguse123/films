import { test } from 'node:test';
import assert from 'node:assert/strict';
import { xmltvTime, isFilm, parseGuide, pickMovie, groupAirings, normTitle } from '../tv.js';
import { tvAlerts } from '../alerts.js';

test('xmltvTime : heure locale avec décalage → UTC', () => {
  assert.equal(xmltvTime('20261025211000 +0100'), Date.UTC(2026, 9, 25, 20, 10));
  assert.equal(xmltvTime('20261019205500 +0200'), Date.UTC(2026, 9, 19, 18, 55));
  assert.equal(xmltvTime('202610192055'), Date.UTC(2026, 9, 19, 20, 55));
  assert.ok(Number.isNaN(xmltvTime('demain')));
});

test('isFilm : cinéma oui, téléfilm, court métrage, documentaire non', () => {
  assert.equal(isFilm(['Cinéma', 'Film Drame']), true);
  assert.equal(isFilm(['Film policier']), true);
  assert.equal(isFilm(['Téléfilm', 'Film Comédie']), false);
  assert.equal(isFilm(['Cinéma', 'Court métrage']), false);
  assert.equal(isFilm(['Documentaire']), false);
  assert.equal(isFilm(['Série']), false);
  assert.equal(isFilm([]), false);
});

const XML = `<?xml version="1.0" encoding="UTF-8"?>
<tv>
  <channel id="Arte.fr"><display-name>Arte</display-name><icon src="https://ex.org/arte.png" /></channel>
  <channel id="CanalPlus.fr"><display-name>Canal+</display-name></channel>
  <programme start="20261021133500 +0200" stop="20261021162000 +0200" channel="Arte.fr">
    <title lang="fr">Interstellar</title>
    <desc lang="fr">Voyage &amp; trou noir.</desc>
    <credits><director>Christopher Nolan</director></credits>
    <date>2014</date>
    <category lang="fr">Cinéma</category><category lang="fr">Film Science-fiction</category>
    <star-rating><value>4/5</value></star-rating>
    <premiere />
  </programme>
  <programme start="20261021200000 +0200" stop="20261021201500 +0200" channel="Arte.fr">
    <title>Petit film</title><category>Cinéma</category>
  </programme>
  <programme start="20261021210000 +0200" stop="20261021223000 +0200" channel="Arte.fr">
    <title>Un magazine</title><category>Magazine</category>
  </programme>
  <programme start="20261022210000 +0200" stop="20261022230000 +0200" channel="CanalPlus.fr">
    <title>L&apos;Été meurtrier</title><category>Film Drame</category>
  </programme>
</tv>`;

test('parseGuide : chaînes, films seulement, entités décodées, courts écartés', () => {
  const { channels, films } = parseGuide(XML);
  assert.deepEqual(channels.get('Arte.fr'), { id: 'Arte.fr', name: 'Arte', icon: 'https://ex.org/arte.png' });
  assert.equal(channels.get('CanalPlus.fr').name, 'Canal+');
  assert.deepEqual(films.map((f) => f.title), ['Interstellar', "L'Été meurtrier"]);
  const [f] = films;
  assert.equal(f.year, 2014);
  assert.equal(f.director, 'Christopher Nolan');
  assert.equal(f.desc, 'Voyage & trou noir.');
  assert.equal(f.rating, '4/5');
  assert.equal(f.premiere, true);
  assert.equal(f.start, Date.UTC(2026, 9, 21, 11, 35));
  assert.equal(films[1].year, null);
});

test('normTitle : accents, ponctuation, esperluette', () => {
  assert.equal(normTitle('L’Été meurtrier !'), "l'ete meurtrier");
  assert.equal(normTitle('Bonnie & Clyde'), 'bonnie et clyde');
});

const r = (id, title, date, votes = 100, original = title) => ({ id, title, original_title: original, release_date: date, vote_count: votes });

test('pickMovie : titre identique et année à un an près', () => {
  const results = [r(1, 'Dune', '1984-12-14', 3000), r(2, 'Dune', '2021-09-15', 12000), r(3, 'Dune : Deuxième partie', '2024-02-27')];
  assert.equal(pickMovie(results, { title: 'Dune', year: 1984 }).id, 1);
  assert.equal(pickMovie(results, { title: 'Dune', year: 2020 }).id, 2);
  assert.equal(pickMovie(results, { title: 'Dune', year: 1995 }), null);
  // Titre original accepté.
  assert.equal(pickMovie([r(4, 'Les Dents de la mer', '1975-06-20', 9000, 'Jaws')], { title: 'Jaws', year: 1975 }).id, 4);
});

test('pickMovie : titre prolongé seulement avec l’année exacte', () => {
  const results = [r(5, 'Silent Hill : Révélation 3D', '2012-10-26')];
  assert.equal(pickMovie(results, { title: 'Silent Hill : Révélation', year: 2012 }).id, 5);
  assert.equal(pickMovie(results, { title: 'Silent Hill : Révélation', year: 2013 }), null);
  assert.equal(pickMovie([r(6, 'Alien 3', '1992-05-22')], { title: 'Alien', year: 1992 }), null); // titre trop court
});

test('pickMovie : sans année, le plus connu des homonymes, pas un inconnu', () => {
  const results = [r(7, 'Gremlins', '1984-06-08', 6000), r(8, 'Gremlins', '2019-01-01', 3)];
  assert.equal(pickMovie(results, { title: 'Gremlins' }).id, 7);
  assert.equal(pickMovie([r(8, 'Gremlins', '2019-01-01', 3)], { title: 'Gremlins' }), null);
});

test('groupAirings : chaînes payantes écartées sauf Canal+ abonné, diffusions finies ignorées', () => {
  const { channels, films } = parseGuide(XML);
  const extra = { ...films[0], start: Date.UTC(2026, 9, 24, 19), stop: Date.UTC(2026, 9, 24, 21) };
  const all = [...films, extra, { channel: 'ParisPremiere.fr', start: Date.UTC(2026, 9, 23, 19), stop: null, title: 'Interstellar', year: 2014 }];
  const matches = new Map([['interstellar|2014', { id: 157336, title: 'Interstellar' }], ["l'ete meurtrier|", { id: 9, title: "L'Été meurtrier" }]]);
  const now = Date.UTC(2026, 9, 20);

  const free = groupAirings(all, matches, channels, { now });
  assert.deepEqual(free.map((i) => i.id), [157336]);
  assert.equal(free[0].media, 'movie');
  assert.deepEqual(free[0].airings.map((a) => [a.channel.name, a.free]), [['Arte', true], ['Arte', true]]);

  const canal = groupAirings(all, matches, channels, { now, canal: true });
  assert.deepEqual(canal.map((i) => i.id), [157336, 9]);
  assert.equal(canal[1].airings[0].free, false);
  assert.equal(canal[0].airings.length, 2); // Paris Première reste écartée

  const later = groupAirings(all, matches, channels, { now: Date.UTC(2026, 9, 22) });
  assert.deepEqual(later.map((i) => i.airings.length), [1]); // la diffusion du 21 est passée
});

test('tvAlerts : film « à voir » sur une chaîne gratuite dans les 8 jours', () => {
  const now = Date.UTC(2026, 9, 19);
  const ch = (id, name) => ({ id, name });
  const items = [
    { id: 1, title: 'Goldfinger', airings: [{ channel: ch('France3.fr', 'France 3'), start: now + 2 * 3600_000, free: true }] },
    { id: 2, title: 'Vu', airings: [{ channel: ch('Arte.fr', 'Arte'), start: now + 3600_000, free: true }] },
    { id: 3, title: 'Payant', airings: [{ channel: ch('CanalPlus.fr', 'Canal+'), start: now + 3600_000, free: false }] },
    { id: 4, title: 'Trop loin', airings: [{ channel: ch('TF1.fr', 'TF1'), start: now + 9 * 864e5, free: true }] },
    { id: 5, title: 'Hors liste', airings: [{ channel: ch('TF1.fr', 'TF1'), start: now + 3600_000, free: true }] },
  ];
  const entries = [1, 2, 3, 4].map((id) => ({ key: `movie:${id}`, media: 'movie', id, watchlist: true, seen: id === 2 }));
  const out = tvAlerts({ entries, items, now });
  assert.equal(out.length, 1);
  assert.deepEqual(out[0], {
    key: 'movie:1', media: 'movie', tmdbId: 1, title: 'Goldfinger', poster_path: undefined,
    id: `tv:movie:1:France3.fr:${now + 2 * 3600_000}`, type: 'tv', channel: 'France 3', start: now + 2 * 3600_000,
  });
});
