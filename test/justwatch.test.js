import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanUrl, cleanOffers, cleanScores } from '../justwatch.js';

test('cleanUrl : retire le suivi, refuse les URL invalides', () => {
  assert.equal(cleanUrl('https://tv.apple.com/fr/movie/x?at=1&ct=2&utm_source=jw&l=fr'), 'https://tv.apple.com/fr/movie/x?l=fr');
  assert.equal(cleanUrl('pas une url'), null);
});

const pkg = (packageId, clearName) => ({ packageId, clearName });

test('cleanOffers : liens, prix triés, départs annoncés', () => {
  const offers = [
    { package: pkg(8, 'Netflix'), monetizationType: 'FLATRATE', standardWebURL: 'https://www.netflix.com/title/1', availableToTime: '2026-10-20T00:00:00Z' },
    { package: pkg(8, 'Netflix'), monetizationType: 'FLATRATE', standardWebURL: 'https://www.netflix.com/title/2', availableToTime: '2099-01-01T00:00:00Z' },
    { package: pkg(2, 'Apple TV'), monetizationType: 'RENT', presentationType: 'HD', retailPriceValue: 4.99, retailPrice: '4,99 €', standardWebURL: 'https://tv.apple.com/x' },
    { package: pkg(2, 'Apple TV'), monetizationType: 'RENT', presentationType: 'SD', retailPriceValue: 3.99, retailPrice: '3,99 €', standardWebURL: 'https://tv.apple.com/x' },
    { package: pkg(3, 'Google'), monetizationType: 'BUY', presentationType: '_4K', retailPriceValue: 13.99, standardWebURL: 'https://play.google.com/x' },
    { monetizationType: 'RENT' },
  ];
  const { links, prices, leaving } = cleanOffers(offers);
  assert.deepEqual(links.map((l) => [l.id, l.url]), [[8, 'https://www.netflix.com/title/1'], [2, 'https://tv.apple.com/x'], [3, 'https://play.google.com/x']]);
  assert.deepEqual(prices.map((p) => [p.id, p.type, p.price]), [[2, 'rent', 3.99], [3, 'buy', 13.99]]);
  assert.deepEqual(prices[0].qualities.map((q) => q.quality), ['SD', 'HD']);
  assert.deepEqual(leaving, [{ id: 8, name: 'Netflix', until: '2026-10-20' }]);
  assert.deepEqual(cleanOffers(), { links: [], prices: [], leaving: [], specs: [] });
});

test('cleanOffers : langues et qualité par plateforme', () => {
  const { specs } = cleanOffers([
    { package: pkg(1899, 'HBO Max'), monetizationType: 'FLATRATE', presentationType: 'HD', audioLanguages: ['en', 'fr'], subtitleLanguages: ['fr'], videoTechnology: [''], audioTechnology: [] },
    { package: pkg(1899, 'HBO Max'), monetizationType: 'FLATRATE', presentationType: '_4K', audioLanguages: ['en', 'de'], subtitleLanguages: ['en'], videoTechnology: ['DOLBY_VISION'], audioTechnology: ['DOLBY_ATMOS'] },
    { package: pkg(8, 'Netflix'), monetizationType: 'FLATRATE', presentationType: 'SD', audioLanguages: [], subtitleLanguages: [] },
    { package: pkg(8, 'Netflix'), monetizationType: 'FLATRATE', presentationType: 'HD' },
  ]);
  assert.deepEqual(specs, [
    { id: 1899, quality: '4K', audio: ['en', 'fr', 'de'], subs: ['fr', 'en'], hdr: 'Dolby Vision', atmos: true },
    { id: 8, quality: 'HD', audio: [], subs: [], hdr: '', atmos: false },
  ]);
});

test('cleanScores', () => {
  assert.equal(cleanScores(null), null);
  assert.equal(cleanScores({}), null);
  assert.deepEqual(cleanScores({ imdbScore: 8.8, imdbVotes: 100, tomatoMeter: 87, certifiedFresh: true }), { imdb: { score: 8.8, votes: 100 }, rt: { score: 87, fresh: true } });
});
