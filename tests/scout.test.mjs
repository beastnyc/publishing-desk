import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gather, postIdeas, readState, writeState } from '../scout/scout.mjs';
import { createServer } from '../server.js';
import { createStore } from '../store.js';

const SINCE = new Date('2027-01-05T12:00:00Z');
const tmp = (p) => mkdtemp(path.join(tmpdir(), p));

async function fakeWritingHome(projects, { wrapped = false } = {}) {
  const server = http.createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.url === '/api/projects') {
      const list = projects.map(({ id, title }) => ({ id, title }));
      return res.end(JSON.stringify(wrapped ? { projects: list } : list));
    }
    const p = projects.find((x) => req.url === `/api/projects/${x.id}`);
    if (p) return res.end(JSON.stringify(p));
    res.statusCode = 404; res.end('{}');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => server.close(r)) };
}

test('gathers new Writing Home inbox items since the last run, as private', async () => {
  const wh = await fakeWritingHome([{
    id: 'genre-less', title: 'Genre-less', inbox: [
      { id: 'in_new', text: 'Why I keep 40 tabs open', at: '2027-01-06T09:00:00Z' },
      { id: 'in_old', text: 'Old thought', at: '2027-01-01T09:00:00Z' },
    ],
  }]);
  try {
    const found = await gather({ since: SINCE, writingHomeUrl: wh.url });
    assert.deepEqual(found.map((c) => c.text), ['Why I keep 40 tabs open']);
    assert.equal(found[0].dedupeKey, 'wh:inbox:in_new');
    assert.equal(found[0].private, true);
    assert.match(found[0].label, /Genre-less/);
  } finally { await wh.close(); }
});

test('reads the project list whether Writing Home wraps it in {projects} or not', async () => {
  // The live Writing Home on the Mini answers {"projects":[...]}.
  const wh = await fakeWritingHome([{
    id: 'inbox', title: 'Inbox', inbox: [{ id: 'in_1', text: 'Tabs as a personality test', at: '2027-01-06T09:00:00Z' }],
  }], { wrapped: true });
  try {
    const found = await gather({ since: SINCE, writingHomeUrl: wh.url });
    assert.deepEqual(found.problems, []);
    assert.deepEqual(found.map((c) => c.text), ['Tabs as a personality test']);
  } finally { await wh.close(); }
});

test('gathers Rabbit Hole notes changed since the last run; public only with fieldnotes: true', async () => {
  const dir = await tmp('pd-notes-');
  await mkdir(path.join(dir, '_notes'));
  const pub = path.join(dir, '_notes', 'Multipotentiality.md');
  const priv = path.join(dir, '_notes', 'Secret plans.md');
  const old = path.join(dir, '_notes', 'Old.md');
  await writeFile(pub, '---\nfieldnotes: true\n---\nHaving many interests is not a flaw.');
  await writeFile(priv, '---\ntitle: Secret\n---\nNot for sharing yet.');
  await writeFile(old, 'Old note');
  const fresh = new Date('2027-01-06T09:00:00Z');
  await utimes(pub, fresh, fresh); await utimes(priv, fresh, fresh);
  const stale = new Date('2027-01-01T09:00:00Z');
  await utimes(old, stale, stale);
  const found = await gather({ since: SINCE, notesDir: dir });
  const byTitle = Object.fromEntries(found.map((c) => [c.label, c]));
  assert.deepEqual(Object.keys(byTitle).sort(), ['Rabbit Hole: Multipotentiality', 'Rabbit Hole: Secret plans']);
  assert.equal(byTitle['Rabbit Hole: Multipotentiality'].private, false);
  assert.equal(byTitle['Rabbit Hole: Secret plans'].private, true);
  assert.match(byTitle['Rabbit Hole: Multipotentiality'].text, /many interests/);
  assert.ok(!byTitle['Rabbit Hole: Multipotentiality'].text.includes('fieldnotes'));
});

test('gathers commits since the last run from project repos, skipping merges', async () => {
  const repo = await tmp('pd-repo-');
  const git = (...args) => execFileSync('git', args, {
    cwd: repo,
    env: { ...process.env, GIT_AUTHOR_DATE: process.env.D, GIT_COMMITTER_DATE: process.env.D },
  });
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: repo });
  execFileSync('git', ['config', 'user.email', 't@example.com'], { cwd: repo });
  execFileSync('git', ['config', 'user.name', 'T'], { cwd: repo });
  process.env.D = '2027-01-01T10:00:00Z';
  git('commit', '-q', '--allow-empty', '-m', 'Old work');
  process.env.D = '2027-01-06T10:00:00Z';
  git('commit', '-q', '--allow-empty', '-m', 'Add manga theme to Rabbit Hole');
  delete process.env.D;
  const found = await gather({ since: SINCE, repos: [{ dir: repo, name: 'rabbit-hole' }] });
  assert.equal(found.length, 1);
  assert.equal(found[0].text, 'Add manga theme to Rabbit Hole');
  assert.match(found[0].dedupeKey, /^gh:rabbit-hole:[0-9a-f]{40}$/);
  assert.match(found[0].url, /^https:\/\/github\.com\/beastnyc\/rabbit-hole\/commit\/[0-9a-f]{40}$/);
});

test('a source that is down is reported, and the others still come through', async () => {
  const dir = await tmp('pd-notes-');
  await mkdir(path.join(dir, '_notes'));
  await writeFile(path.join(dir, '_notes', 'A.md'), 'Note A');
  const found = await gather({ since: new Date(0), writingHomeUrl: 'http://127.0.0.1:9', notesDir: dir });
  assert.deepEqual(found.map((c) => c.label), ['Rabbit Hole: A']);
  assert.equal(found.problems.length, 1);
  assert.match(found.problems[0], /Writing Home/);
});

test('posting ideas reports what was added, skipped as duplicate, or over the daily limit', async () => {
  const store = createStore({ dir: await tmp('pd-scout-desk-') });
  const server = createServer({ store, now: () => new Date('2027-01-06T12:00:00Z'), ideasKey: 'k' });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const deskUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    const idea = (n) => ({ kind: 'post', text: `Idea ${n}`, dedupeKey: `x:${n}`, source: { label: 'test' } });
    const ideas = [1, 2, 3, 4, 5, 6].map(idea).concat([idea(1)]);
    const report = await postIdeas({ deskUrl, key: 'k', ideas });
    assert.deepEqual(report.map((r) => r.result), ['added', 'added', 'added', 'added', 'added', 'over limit', 'duplicate']);
    const wrong = await postIdeas({ deskUrl, key: 'nope', ideas: [idea(9)] });
    assert.equal(wrong[0].result, 'refused: Wrong or missing ideas key');
  } finally { await new Promise((r) => server.close(r)); }
});

test('the last-run time is saved and read back; first run looks back one day', async () => {
  const file = path.join(await tmp('pd-state-'), 'scout-state.json');
  const now = new Date('2027-01-06T12:00:00Z');
  assert.equal((await readState(file, now)).toISOString(), '2027-01-05T12:00:00.000Z');
  await writeState(file, now);
  assert.equal((await readState(file, new Date('2027-01-07T12:00:00Z'))).toISOString(), now.toISOString());
});
