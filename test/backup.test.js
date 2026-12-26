import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readdir, readFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createBackup } from '../backup.js';

test('sauvegarde : une copie par jour, fichiers illisibles écartés, rotation', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'films-bk-'));
  await writeFile(path.join(dir, 'library.json'), '{"movie:1":{"id":1}}');
  await writeFile(path.join(dir, 'settings.json'), '{cassé');
  await writeFile(path.join(dir, 'titles-index.json'), '{}');
  const bk = createBackup({ dataDir: dir, keep: 2 });
  const t0 = new Date(2026, 10, 24, 12).getTime();
  const a = await bk.run(t0);
  assert.equal(a.created, true);
  assert.deepEqual(await readdir(path.join(dir, 'backups', a.day)), ['library.json']);
  assert.equal((await bk.run(t0 + 3600e3)).created, false, 'une seule par jour');
  await writeFile(path.join(dir, 'library.json'), '{}');
  assert.equal(await readFile(path.join(dir, 'backups', a.day, 'library.json'), 'utf8'), '{"movie:1":{"id":1}}');
  await bk.run(t0 + 86400e3);
  await bk.run(t0 + 2 * 86400e3);
  assert.equal((await readdir(path.join(dir, 'backups'))).length, 2, 'rotation');
  const st = await bk.status();
  assert.equal(st.count, 2);
  const ex = await bk.exportAll();
  assert.deepEqual(Object.keys(ex.files), ['library.json']);
});

test('sauvegarde : dossier vide, rien créé', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'films-bk-'));
  await mkdir(path.join(dir, 'x'));
  const r = await createBackup({ dataDir: dir }).run();
  assert.equal(r.created, false);
  assert.deepEqual(await readdir(dir), ['x']);
});
