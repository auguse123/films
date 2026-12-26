import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { cleanKey, loadKey, saveKey, checkKey, isLocal } from '../setup.js';

const V3 = '0123456789abcdef0123456789abcdef';
const V4 = 'eyJhbGciOiJIUzI1NiJ9.eyJhdWQiOiJ0ZXN0In0.c2lnbmF0dXJl-_x';

test('cleanKey : les deux formats, collage sale toléré, le reste refusé', () => {
  assert.equal(cleanKey(` ${V3}\n`), V3);
  assert.equal(cleanKey(`Bearer ${V4.slice(0, 30)}\n${V4.slice(30)}`), V4);
  for (const bad of ['', null, 'bonjour', `${V3}0`, { a: 1 }]) assert.equal(cleanKey(bad), null);
});

test('clé gardée puis relue, fichier privé ; absente : chaîne vide', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'films-key-'));
  try {
    assert.equal(await loadKey(dir), '');
    await saveKey(path.join(dir, 'neuf'), V3);
    assert.equal(await loadKey(path.join(dir, 'neuf')), V3);
    if (process.platform !== 'win32') assert.equal((await stat(path.join(dir, 'neuf', 'tmdb-key.json'))).mode & 0o777, 0o600);
  } finally {
    await rm(dir, { recursive: true });
  }
});

test('checkKey : bonne, refusée, hors ligne ; le jeton long voyage dans l’en-tête', async () => {
  let seen;
  const reply = (status) => async (url, o) => { seen = { url: String(url), o }; return { ok: status === 200, status }; };
  assert.equal(await checkKey(V4, 'https://x.test/3/', reply(200)), 'ok');
  assert.ok(!seen.url.includes(V4) && seen.o.headers.authorization === `Bearer ${V4}`);
  assert.equal(await checkKey(V3, 'https://x.test/3/', reply(401)), 'refused');
  assert.equal(await checkKey(V3, 'https://x.test/3/', reply(500)), 'offline');
  assert.equal(await checkKey(V3, 'https://x.test/3/', async () => { throw new Error('réseau'); }), 'offline');
});

test('isLocal : refuse un autre appareil, une autre page et une adresse détournée', () => {
  const req = (ip, host, origin) => ({ socket: { remoteAddress: ip }, headers: { host, ...(origin && { origin }) } });
  assert.ok(isLocal(req('127.0.0.1', 'localhost:4321', 'http://localhost:4321')));
  assert.ok(!isLocal(req('192.168.1.5', 'localhost:4321')));
  assert.ok(!isLocal(req('127.0.0.1', 'pirate.example:4321', 'http://pirate.example:4321')));
  assert.ok(!isLocal(req('127.0.0.1', 'localhost:4321', 'https://pirate.example')));
});
