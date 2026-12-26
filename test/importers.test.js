import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { parseCsv, readZip, mergeItems, fromLetterboxd, fromImdb, fromTrakt, fromNetflix, parseText, parseImport } from '../public/importers.js';

test('parseCsv : guillemets, retours à la ligne, BOM, CRLF', () => {
  const rows = parseCsv('﻿Name,Note\r\n"Le ""Parrain""","a,\nb"\r\n\r\nX,\n');
  assert.deepEqual(rows, [{ Name: 'Le "Parrain"', Note: 'a,\nb' }, { Name: 'X', Note: '' }]);
});

test('mergeItems : fusionne les doublons, vu l’emporte sur à voir', () => {
  const out = mergeItems([
    { title: 'A', year: 2000, media: 'movie', watchlist: true, seen: false, rating: null, watchedAt: 1 },
    { title: 'a', year: 2000, media: 'movie', watchlist: false, seen: true, rating: 'up', watchedAt: 5 },
    { title: '' },
  ]);
  assert.equal(out.length, 1);
  assert.deepEqual([out[0].seen, out[0].watchlist, out[0].rating, out[0].watchedAt], [true, false, 'up', 5]);
});

const LB_WATCHED = 'Date,Name,Year,Letterboxd URI\n2024-01-02,Heat,1995,https://boxd.it/a\n2024-01-03,Alien,1979,https://boxd.it/b\n';
const LB_RATINGS = 'Date,Name,Year,Letterboxd URI,Rating\n2024-01-02,Heat,1995,https://boxd.it/a,4.5\n2024-01-03,Alien,1979,https://boxd.it/b,1.5\n';
const LB_WATCHLIST = 'Date,Name,Year,Letterboxd URI\n2024-02-01,Ran,1985,https://boxd.it/c\n';

test('fromLetterboxd : vus, notes, à voir ; listes ignorées', () => {
  const items = fromLetterboxd({ 'watched.csv': LB_WATCHED, 'ratings.csv': LB_RATINGS, 'watchlist.csv': LB_WATCHLIST, 'lists/top.csv': LB_WATCHLIST.replace('Ran', 'Autre') });
  const by = Object.fromEntries(items.map((i) => [i.title, i]));
  assert.deepEqual(Object.keys(by).sort(), ['Alien', 'Heat', 'Ran']);
  assert.equal(by.Heat.rating, 'up');
  assert.equal(by.Alien.rating, 'down');
  assert.equal(by.Ran.watchlist, true);
  assert.equal(by.Heat.year, 1995);
  assert.deepEqual([by.Heat.stars, by.Alien.stars, by.Ran.stars], [4.5, 1.5, null]);
});

test('fromImdb : notes sur 10, séries, épisodes ignorés', () => {
  const items = fromImdb([
    { Const: 'tt0113277', Title: 'Heat', Year: '1995', 'Title Type': 'Movie', 'Your Rating': '9', 'Date Rated': '2024-01-02' },
    { Const: 'tt0903747', Title: 'Breaking Bad', Year: '2008', 'Title Type': 'TV Series', 'Your Rating': '' },
    { Const: 'tt1', Title: 'Pilot', 'Title Type': 'TV Episode', 'Your Rating': '8' },
  ]);
  assert.deepEqual(items.map((i) => [i.imdbId, i.media, i.seen, i.watchlist, i.rating]), [
    ['tt0113277', 'movie', true, false, 'up'],
    ['tt0903747', 'tv', false, true, null],
  ]);
});

test('fromTrakt : historique, watchlist, séries suivies', () => {
  const items = fromTrakt({
    history: [
      { type: 'movie', watched_at: '2024-01-02T20:00:00Z', movie: { title: 'Heat', year: 1995, ids: { tmdb: 949, imdb: 'tt0113277' } } },
      { type: 'episode', watched_at: '2024-01-03T20:00:00Z', show: { title: 'Dark', year: 2017, ids: { tmdb: 70523 } } },
    ],
    watchlist: [{ type: 'movie', listed_at: '2024-02-01T00:00:00Z', movie: { title: 'Ran', year: 1985, ids: { tmdb: 11645 } } }],
  });
  const by = Object.fromEntries(items.map((i) => [i.title, i]));
  assert.deepEqual([by.Heat.seen, by.Heat.tmdbId, by.Heat.imdbId], [true, 949, 'tt0113277']);
  assert.deepEqual([by.Dark.media, by.Dark.follow, by.Dark.seen], ['tv', true, false]);
  assert.deepEqual([by.Ran.watchlist, by.Ran.seen], [true, false]);
});

test('fromNetflix : épisodes regroupés par série, films vus', () => {
  const items = fromNetflix([
    { Title: 'Dark: Saison 1: Secrets', Date: '31/01/2024' },
    { Title: 'Dark: Saison 2: Chapitre', Date: '01/02/2024' },
    { Title: 'Roma', Date: '1/31/24' },
  ]);
  const by = Object.fromEntries(items.map((i) => [i.title, i]));
  assert.equal(items.length, 2);
  assert.deepEqual([by.Dark.media, by.Dark.follow], ['tv', true]);
  assert.equal(by.Dark.watchedAt, Date.UTC(2024, 1, 1));
  assert.deepEqual([by.Roma.media, by.Roma.seen, by.Roma.watchedAt], ['movie', true, Date.UTC(2024, 0, 31)]);
});

test('parseText : reconnaît la source', () => {
  assert.equal(parseText('watched.csv', LB_WATCHED).source, 'Letterboxd');
  assert.equal(parseText('ratings.csv', 'Const,Your Rating,Title,Title Type\ntt1,8,A,Movie\n').source, 'IMDb');
  assert.equal(parseText('ViewingActivity.csv', 'Title,Date\nRoma,1/31/24\n').source, 'Netflix');
  assert.equal(parseText('export.json', '[]').source, 'Trakt');
  assert.throws(() => parseText('x.csv', 'a,b\n1,2\n'), /Format non reconnu/);
  assert.throws(() => parseText('x.json', '{oops'), /JSON illisible/);
});

// Archive ZIP minimale construite à la main (un fichier stocké, un compressé).
function zip(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text);
    const deflate = name.endsWith('.csv') && raw.length > 40;
    const data = deflate ? deflateRawSync(raw) : raw;
    const nameBuf = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(deflate ? 8 : 0, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(deflate ? 8 : 0, 10);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBuf, data);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(Object.keys(files).length, 8);
  eocd.writeUInt16LE(Object.keys(files).length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, eocd]);
}

test('readZip : fichiers stockés et compressés, seuls les CSV', async () => {
  const buf = zip({ 'watched.csv': LB_WATCHED, 'w.csv': 'a\n1\n', 'readme.txt': 'x' });
  const files = await readZip(buf);
  assert.deepEqual(Object.keys(files).sort(), ['w.csv', 'watched.csv']);
  assert.equal(files['watched.csv'], LB_WATCHED);
  await assert.rejects(readZip(Buffer.from('pas un zip, vraiment pas du tout')), /ZIP illisible/);
});

test('parseImport : archive Letterboxd complète', async () => {
  const buf = zip({ 'watched.csv': LB_WATCHED, 'ratings.csv': LB_RATINGS, 'watchlist.csv': LB_WATCHLIST });
  const file = { name: 'letterboxd-export.zip', arrayBuffer: async () => buf };
  const { source, items } = await parseImport(file);
  assert.equal(source, 'Letterboxd');
  assert.equal(items.length, 3);
  const bad = { name: 'autre.zip', arrayBuffer: async () => zip({ 'readme.csv': 'a\n1\n' }) };
  await assert.rejects(parseImport(bad), /sans fichier Letterboxd/);
});
