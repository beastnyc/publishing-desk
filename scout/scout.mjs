#!/usr/bin/env node
// Margot's idea scout helper. It gathers raw material; Margot writes the ideas.
//   node scout/scout.mjs gather            -> JSON of new material since the last run
//   node scout/scout.mjs post ideas.json   -> sends Margot's ideas to Publishing Desk
//   node scout/scout.mjs trending          -> today's trending topics that match a pillar (max 3)
//   node scout/scout.mjs done              -> records this run, so tomorrow starts here
import { execFile } from 'node:child_process';
import { readdir, readFile, stat, writeFile, mkdir, rename } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { trending } from './trending.mjs';

const run = promisify(execFile);
const DAY_MS = 24 * 60 * 60 * 1000;

async function getJson(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return res.json();
}

async function fromWritingHome(base, since) {
  const out = [];
  const listed = await getJson(`${base}/api/projects`);
  // Writing Home answers {"projects": [...]}; accept a bare list too.
  const projects = Array.isArray(listed) ? listed : listed?.projects;
  if (!Array.isArray(projects)) throw new Error('/api/projects did not return a project list');
  for (const { id } of projects) {
    const p = await getJson(`${base}/api/projects/${encodeURIComponent(id)}`);
    for (const item of p.inbox ?? []) {
      if (!item.at || new Date(item.at) <= since) continue;
      out.push({
        source: 'writing-home', label: `Writing Home inbox: ${p.title ?? id}`, text: item.text,
        url: null, private: true, dedupeKey: `wh:inbox:${item.id}`, at: item.at,
      });
    }
  }
  return out;
}

function splitFront(raw) {
  const m = raw.match(/^---\n([\s\S]*?)\n---\n?/);
  return m ? { front: m[1], body: raw.slice(m[0].length) } : { front: '', body: raw };
}

async function fromNotes(dir, since) {
  const notes = path.join(dir, '_notes');
  const out = [];
  for (const name of (await readdir(notes)).filter((n) => n.endsWith('.md')).sort()) {
    const file = path.join(notes, name);
    const { mtime } = await stat(file);
    if (mtime <= since) continue;
    const { front, body } = splitFront(await readFile(file, 'utf8'));
    const title = name.slice(0, -3);
    out.push({
      source: 'rabbit-hole', label: `Rabbit Hole: ${title}`, text: body.trim().slice(0, 600),
      url: null, private: !/^fieldnotes:\s*true\s*$/m.test(front),
      dedupeKey: `rh:${title}:${mtime.toISOString().slice(0, 10)}`, at: mtime.toISOString(),
    });
  }
  return out;
}

async function fromRepo({ dir, name }, since) {
  const { stdout } = await run('git', ['-C', dir, 'log', `--since=${since.toISOString()}`, '--no-merges', '--format=%H%x09%cI%x09%s']);
  return stdout.split('\n').filter(Boolean).map((line) => {
    const [sha, at, subject] = line.split('\t');
    return {
      source: 'commit', label: `${name} commit`, text: subject,
      url: `https://github.com/beastnyc/${name}/commit/${sha}`, private: true,
      dedupeKey: `gh:${name}:${sha}`, at,
    };
  });
}

export async function gather({ since, writingHomeUrl, notesDir, repos = [] }) {
  const jobs = [];
  if (writingHomeUrl) jobs.push(['Writing Home', () => fromWritingHome(writingHomeUrl, since)]);
  if (notesDir) jobs.push(['Rabbit Hole notes', () => fromNotes(notesDir, since)]);
  for (const repo of repos) jobs.push([`repo ${repo.name}`, () => fromRepo(repo, since)]);
  const found = [];
  const problems = [];
  for (const [label, job] of jobs) {
    try { found.push(...await job()); } catch (err) { problems.push(`${label}: ${err.message}`); }
  }
  found.problems = problems;
  return found;
}

const RESULT = { 201: 'added', 409: 'duplicate', 429: 'over limit' };

export async function postIdeas({ deskUrl, key, ideas }) {
  const report = [];
  for (const idea of ideas) {
    const res = await fetch(`${deskUrl}/api/ideas`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify(idea),
    });
    const body = await res.json().catch(() => ({}));
    report.push({ text: idea.text, result: RESULT[res.status] ?? `refused: ${body.error ?? res.status}` });
  }
  return report;
}

export async function readState(file, now = new Date()) {
  try {
    return new Date(JSON.parse(await readFile(file, 'utf8')).lastRun);
  } catch (err) {
    if (err.code === 'ENOENT') return new Date(now.getTime() - DAY_MS);
    throw err;
  }
}

export async function writeState(file, now = new Date()) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(`${file}.tmp`, JSON.stringify({ lastRun: now.toISOString() }) + '\n');
  await rename(`${file}.tmp`, file);
}

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const STATE = process.env.SCOUT_STATE ?? path.join(ROOT, 'data', 'scout-state.json');

async function main([cmd, arg]) {
  const env = process.env;
  if (cmd === 'gather') {
    const repos = (env.SCOUT_REPOS ?? '').split(',').filter(Boolean)
      .map((dir) => ({ dir, name: path.basename(dir) }));
    const found = await gather({
      since: await readState(STATE),
      writingHomeUrl: env.WRITING_HOME_URL ?? 'http://127.0.0.1:5193',
      notesDir: env.SCOUT_NOTES_DIR,
      repos,
    });
    console.log(JSON.stringify({ material: found, problems: found.problems }, null, 2));
  } else if (cmd === 'post') {
    if (!env.PUBLISHING_DESK_IDEAS_KEY) throw new Error('Set PUBLISHING_DESK_IDEAS_KEY');
    const ideas = JSON.parse(await readFile(arg, 'utf8'));
    const report = await postIdeas({
      deskUrl: env.PUBLISHING_DESK_URL ?? 'http://127.0.0.1:5194', key: env.PUBLISHING_DESK_IDEAS_KEY, ideas,
    });
    console.log(JSON.stringify(report, null, 2));
  } else if (cmd === 'trending') {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
    const result = await trending({
      today,
      blueskyUrl: env.BLUESKY_TRENDING === 'off' ? null : (env.BLUESKY_TRENDING ?? 'https://public.api.bsky.app'),
      threadsUrl: 'https://graph.threads.com/v1.0',
      threadsToken: env.THREADS_TOKEN,
    });
    console.log(JSON.stringify(result, null, 2));
  } else if (cmd === 'done') {
    await writeState(STATE);
    console.log(`Recorded this run in ${STATE}`);
  } else {
    console.error('Usage: scout.mjs gather | trending | post <ideas.json> | done');
    process.exit(2);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((err) => { console.error(err.message); process.exit(1); });
}
