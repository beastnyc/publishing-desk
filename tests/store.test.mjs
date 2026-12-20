import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createStore, EMPTY } from '../store.js';

const tmp = () => mkdtemp(path.join(tmpdir(), 'pd-store-'));

test('load on a fresh folder returns the empty shape', async () => {
  const store = createStore({ dir: await tmp() });
  assert.deepEqual(await store.load(), EMPTY);
});

test('save then load round-trips the data', async () => {
  const store = createStore({ dir: await tmp() });
  const data = { ...EMPTY, weeks: [{ weekOf: '2027-01-04', pillar: 'Taking back the web' }] };
  await store.save(data);
  assert.deepEqual(await store.load(), data);
});

test('a crash mid-save leaves the previous file whole', async () => {
  const dir = await tmp();
  const good = createStore({ dir });
  await good.save({ ...EMPTY, weeks: [{ weekOf: '2027-01-04' }] });
  const crashing = createStore({
    dir,
    fs: { rename: async () => { throw new Error('power cut'); } },
  });
  await assert.rejects(crashing.save({ ...EMPTY, weeks: [] }), /power cut/);
  const onDisk = JSON.parse(await readFile(path.join(dir, 'publishing.json'), 'utf8'));
  assert.deepEqual(onDisk.weeks, [{ weekOf: '2027-01-04' }]);
});

test('keeps one dated backup per day, dropping any older than 14 days', async () => {
  const dir = await tmp();
  await mkdir(path.join(dir, 'backups'));
  for (let d = 1; d <= 16; d++) {
    const day = `2026-12-${String(d).padStart(2, '0')}`;
    await writeFile(path.join(dir, 'backups', `publishing-${day}.json`), '{}');
  }
  const store = createStore({ dir, now: () => new Date('2026-12-20T15:00:00Z') });
  await store.save({ ...EMPTY });
  await store.save({ ...EMPTY, weeks: [{ weekOf: 'x' }] });
  const files = (await readdir(path.join(dir, 'backups'))).sort();
  assert.equal(files.length, 11); // Dec 7..16 plus today
  assert.equal(files.at(-1), 'publishing-2026-12-20.json');
  assert.equal(files[0], 'publishing-2026-12-07.json');
});
