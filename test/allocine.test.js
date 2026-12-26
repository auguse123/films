import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRatings, parseShowtimes, parseProgram, parseTheaters } from '../allocine.js';

test('parseRatings : notes presse et spectateurs', () => {
  const html = '<div><span>Presse</span> <span>4,1</span> <span>32 critiques</span></div><script>Presse 1,0</script><div>Spectateurs <b>4,5</b> 12 345 notes</div>';
  assert.deepEqual(parseRatings(html), { press: { score: 4.1, count: 32 }, users: { score: 4.5, count: 12345 } });
  assert.deepEqual(parseRatings('<p>rien</p>'), {});
});

test('parseShowtimes : versions, formats, tri, salles sans séance ignorées', () => {
  const results = [
    {
      theater: { internalId: 'P1', name: ' Pathé ', location: { address: '1 rue', city: 'Lyon', zip: '69001' } },
      showtimes: {
        dubbed: [{ startsAt: '2026-10-11T20:00:00', diffusionVersion: 'DUBBED', tags: ['Format.Projection.Digital'] }],
        original_st: [{ startsAt: '2026-10-11T14:00:00', diffusionVersion: 'ORIGINAL', tags: ['Format.Projection.ThreeD'], data: { ticketing: [{ type: 'DESKTOP', urls: ['https://t/1'] }] } }],
      },
    },
    { theater: { internalId: 'P2', name: 'Vide' }, showtimes: {} },
  ];
  const out = parseShowtimes(results);
  assert.equal(out.length, 1);
  assert.deepEqual(out[0].theater, { id: 'P1', name: 'Pathé', address: '1 rue', city: 'Lyon', zip: '69001' });
  assert.deepEqual(out[0].times, [
    { at: '2026-10-11T14:00:00', version: 'VOST', format: '3D', url: 'https://t/1' },
    { at: '2026-10-11T20:00:00', version: 'VF', format: null, url: null },
  ]);
});

test('parseTheaters : cartes de la page « cinémas près de »', () => {
  const html = `<div class="theater-card hred" data-theater="{&quot;id&quot;:&quot;P0012&quot;,&quot;name&quot;:&quot;UGC Ciné Cité Bercy&quot;}">
      <address class="address">2 cour Saint-Émilion
        75012 Paris</address></div>
    <div class="theater-card" data-theater="{oups}"></div>
    <div class="theater-card" data-theater="{&quot;id&quot;:&quot;C0159&quot;,&quot;name&quot;:&quot;L&#039;Arlequin &amp; Cie &quot;}"><address>76 rue de Rennes</address></div>`;
  assert.deepEqual(parseTheaters(html), [
    { id: 'P0012', name: 'UGC Ciné Cité Bercy', address: '2 cour Saint-Émilion 75012 Paris' },
    { id: 'C0159', name: "L'Arlequin & Cie", address: '76 rue de Rennes' },
  ]);
});

test('parseProgram : films d’une salle avec leurs séances', () => {
  const out = parseProgram([
    {
      movie: {
        title: 'Dune', originalTitle: 'Dune', runtime: '2h 35min',
        genres: [{ translate: 'Science-fiction' }, { translate: 'Aventure' }, { translate: 'Action' }],
        poster: { url: 'https://fr.web.img6.acsta.net/img/a.jpg' },
        releases: [{ releaseDate: { date: '2021-09-15' } }],
      },
      showtimes: {
        original: [{ startsAt: '2026-10-11T20:30:00', diffusionVersion: 'ORIGINAL', tags: ['Format.Projection.IMAX'] }],
        multiple: [{ startsAt: '2026-10-11T14:00:00', diffusionVersion: 'DUBBED', tags: [] }],
      },
    },
    { movie: { title: 'Sans séance' }, showtimes: {} },
  ]);
  assert.equal(out.length, 1);
  assert.equal(out[0].year, 2021);
  assert.deepEqual(out[0].genres, ['Science-fiction', 'Aventure']);
  assert.deepEqual(out[0].times.map((t) => t.at.slice(11, 16)), ['14:00', '20:30']);
  assert.equal(out[0].times[1].format, 'IMAX');
});
