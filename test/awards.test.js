import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarizeAwards, summarizeCanon, summarizeOrigins } from '../awards.js';

const row = (label, year) => ({ awardLabel: { value: label }, ...(year ? { year: { value: String(year) } } : {}) });

test('summarizeAwards regroupe par famille, trie par prestige, compte le reste', () => {
  const out = summarizeAwards([
    row('Oscar du meilleur scénario original', 2020),
    row('prix de la Gilde Film', 2019),
    row('Palme d\'or', 2019),
    row('Oscar du meilleur film', 2020),
    row('Oscar du meilleur film', 2020),
    row('Golden Globe du meilleur film en langue étrangère', 2020),
    row('Q12345', 2020),
    row('César du meilleur film', 2002),
  ]);
  assert.deepEqual(out.families.map((f) => [f.id, f.label, f.count, f.year, f.headline]), [
    ['palme', "Palme d'or", 1, 2019, "Palme d'or"],
    ['oscar', 'Oscars', 2, 2020, 'Oscar du meilleur film'],
    ['cesar', 'César', 1, 2002, 'César du meilleur film'],
    ['globe', 'Golden Globe', 1, 2020, null],
  ]);
  assert.equal(out.others, 1);
  assert.equal(out.families[1].items[0].label, 'Oscar du meilleur film');
});

test('summarizeAwards : liste vide', () => {
  assert.deepEqual(summarizeAwards([]), { families: [], others: 0 });
  assert.deepEqual(summarizeAwards(undefined), { families: [], others: 0 });
});

const v = (x) => (x == null ? undefined : { value: String(x) });
const pick = (o) => Object.fromEntries(Object.entries(o).filter(([, x]) => x !== undefined));

test('summarizeCanon dédoublonne par film, garde la première année, trie du plus récent', () => {
  const r = (tmdb, year, l) => pick({ tmdb: v(tmdb), year: v(year), l: v(l) });
  assert.deepEqual(summarizeCanon([r(10, 1999, 'A'), r(20, 2010, 'B'), r(10, 1998), r(30), r(null, 2000, 'X')]), [
    { id: 20, year: 2010, title: 'B' },
    { id: 10, year: 1998, title: 'A' },
    { id: 30, year: null, title: '' },
  ]);
});

test('summarizeOrigins sépare sources, titres dérivés et autres versions', () => {
  const r = (rel, item, o = {}) => pick({ rel: v(rel), item: v(item), itemLabel: v(o.label), kindLabel: v(o.kind), authorLabel: v(o.author), tmdb: v(o.tmdb), tmdbTv: v(o.tv), date: v(o.date) });
  const out = summarizeOrigins([
    r('source', 'Q1', { label: 'Scarface', kind: 'roman', author: 'Armitage Trail', date: '1930-01-01T00:00:00Z' }),
    r('source', 'Q2', { label: 'Scarface', kind: 'film', tmdb: 877, date: '1932-05-01T00:00:00Z' }),
    r('source', 'Q2', { label: 'Scarface', kind: 'film', tmdb: 877, date: '1932-04-09T00:00:00Z' }),
    r('sibling', 'Q2', { label: 'Scarface', tmdb: 877, date: '1932-04-09T00:00:00Z' }),
    r('sibling', 'Q3', { label: 'Scarface (série)', tv: 55, date: '2030-01-01T00:00:00Z' }),
    r('sibling', 'Q4', { label: 'Pièce sans TMDB', date: '1950-01-01T00:00:00Z' }),
    r('derived', 'Q5', { label: 'Suite', tmdb: 99, date: '1990-01-01T00:00:00Z' }),
    r('sibling', 'Q5', { label: 'Suite', tmdb: 99 }),
    r('source', 'Q6', { label: 'Q6' }),
  ]);
  assert.deepEqual(out.sources, [
    { label: 'Scarface', kind: 'roman', author: 'Armitage Trail', year: 1930, media: null, id: null },
    { label: 'Scarface', kind: 'film', author: '', year: 1932, media: 'movie', id: 877 },
  ]);
  assert.deepEqual(out.derived.map((e) => [e.media, e.id, e.year]), [['movie', 99, 1990]]);
  assert.deepEqual(out.siblings.map((e) => [e.media, e.id, e.year]), [['tv', 55, 2030]]);
});
