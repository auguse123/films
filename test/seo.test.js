import { test } from 'node:test';
import assert from 'node:assert/strict';
import { slug, esc, titlePath, parseTitlePath, renderSitemap } from '../seo.js';

test('slug : minuscules, sans accents ni ponctuation', () => {
  assert.equal(slug('L’Été dernier : à Paris!'), 'l-ete-dernier-a-paris');
});

test('esc : échappe le HTML', () => {
  assert.equal(esc(`<a href="x">&'</a>`), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
});

test('titlePath et parseTitlePath sont réciproques', () => {
  assert.equal(titlePath('movie', 27205, 'Inception'), '/film/27205-inception');
  assert.equal(titlePath('tv', 1396, 'Breaking Bad'), '/serie/1396-breaking-bad');
  assert.deepEqual(parseTitlePath('/film/27205-inception'), { media: 'movie', id: 27205, slug: 'inception' });
  assert.deepEqual(parseTitlePath('/serie/1396/'), { media: 'tv', id: 1396, slug: '' });
  assert.equal(parseTitlePath('/film/abc'), null);
  assert.equal(parseTitlePath('/autre/1'), null);
});

test('renderSitemap : une URL par titre', () => {
  const xml = renderSitemap([{ media: 'movie', id: 1, title: 'A & B' }], 'http://h');
  assert.match(xml, /<loc>http:\/\/h\/film\/1-a-et-b<\/loc>/);
});
