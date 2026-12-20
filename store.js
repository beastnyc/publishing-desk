import * as realFs from 'node:fs/promises';
import path from 'node:path';

export const EMPTY = Object.freeze({ weeks: [], cuts: [], checks: [], monthly: [], ideas: [] });
const KEEP_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

const isoDay = (d) => d.toISOString().slice(0, 10);

export function createStore({ dir, now = () => new Date(), fs = {} } = {}) {
  const io = { ...realFs, ...fs };
  const file = path.join(dir, 'publishing.json');
  const backups = path.join(dir, 'backups');

  async function load() {
    try {
      return { ...EMPTY, ...JSON.parse(await io.readFile(file, 'utf8')) };
    } catch (err) {
      if (err.code === 'ENOENT') return structuredClone({ ...EMPTY });
      throw err;
    }
  }

  async function save(data) {
    await io.mkdir(dir, { recursive: true });
    const json = JSON.stringify(data, null, 2) + '\n';
    const temp = `${file}.${process.pid}.tmp`;
    await io.writeFile(temp, json);
    await io.rename(temp, file); // atomic swap: the old file stays whole until this succeeds
    await backup(json);
  }

  async function backup(json) {
    await io.mkdir(backups, { recursive: true });
    const today = now();
    await io.writeFile(path.join(backups, `publishing-${isoDay(today)}.json`), json);
    const oldest = isoDay(new Date(today.getTime() - (KEEP_DAYS - 1) * DAY_MS));
    for (const name of await io.readdir(backups)) {
      const m = name.match(/^publishing-(\d{4}-\d{2}-\d{2})\.json$/);
      if (m && m[1] < oldest) await io.rm(path.join(backups, name));
    }
  }

  return { load, save, file };
}
