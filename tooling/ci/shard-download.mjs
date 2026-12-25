import { execFileSync } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runGh } from './api-budget.mjs';

export const SHARD = /^real-app-journeys-shard-/;
export const api = (path) => JSON.parse(runGh(['api', path]));

const newer = (a, b) => (Date.parse(a.created_at) - Date.parse(b.created_at) || a.id - b.id) > 0;
const canonicalShard = (name) => name.replace(/-retry$/, '');
/** Of the artifacts of one shard (including `-retry`), which a re-run leaves beside the first try's, the newest. */
export function newestArtifacts(artifacts) {
  const byKey = new Map();
  for (const a of artifacts ?? []) {
    const key = canonicalShard(a.name);
    if (!a.expired && (!byKey.has(key) || newer(a, byKey.get(key)))) byKey.set(key, a);
  }
  return [...byKey.values()];
}

export function unpack(repo, artifact, dir) {
  const zip = join(dir, 'a.zip');
  const out = openSync(zip, 'w');
  try {
    runGh(['api', `repos/${repo}/actions/artifacts/${artifact.id}/zip`], { stdio: ['ignore', out, 'pipe'] });
  } finally {
    closeSync(out);
  }
  execFileSync('sh', ['-c', 'unzip -qo "$1" -d "$2" && rm -f "$1" && find "$2" -type l -delete', 'sh', zip, dir], {
    stdio: ['ignore', 'ignore', 'pipe'],
  });
}

/** One JSON file of an artifact, or null when it doesn't hold it. */
export function artifactJson(repo, artifact, file) {
  const dir = mkdtempSync(join(tmpdir(), 'artifact-'));
  try {
    unpack(repo, artifact, dir);
    const at = join(dir, file);
    return existsSync(at) ? JSON.parse(readFileSync(at, 'utf8')) : null;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function listArtifacts(repo, run, get = api) {
  const out = [];
  for (let page = 1; ; page++) {
    const res = get(`repos/${repo}/actions/runs/${run.id}/artifacts?per_page=100&page=${page}`);
    const batch = res?.artifacts ?? [];
    out.push(...batch);
    if (batch.length < 100 || (typeof res?.total_count === 'number' && out.length >= res.total_count)) break;
  }
  return out;
}

export function takeNewest(repo, run, dir, { list = listArtifacts, get = unpack, log = console.log } = {}) {
  const all = list(repo, run).filter((a) => SHARD.test(a.name) && !a.expired);
  const taken = [];
  for (const a of newestArtifacts(all)) {
    const key = canonicalShard(a.name);
    for (const b of all) {
      if (canonicalShard(b.name) === key && b.name !== a.name) rmSync(join(dir, b.name), { recursive: true, force: true });
    }
    const older = all.find((b) => canonicalShard(b.name) === key && b.id > a.id);
    if (!older) continue;
    const into = join(dir, a.name);
    rmSync(into, { recursive: true, force: true });
    mkdirSync(into, { recursive: true });
    get(repo, a, into);
    log(`${a.name}: took the result of ${a.created_at} in place of the one of ${older.created_at}`);
    taken.push(a.name);
  }
  return taken;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const [cmd, id, dir] = process.argv.slice(2);
  if (cmd !== 'newest' || !id || !dir) {
    console.error('usage: shard-download.mjs newest <run id> <shards dir>');
    process.exit(2);
  }
  try {
    const taken = takeNewest(process.env.GITHUB_REPOSITORY, { id }, dir);
    console.log(`shards whose newest result has the lower id: ${taken.length}`);
  } catch (e) {
    console.error(`::error::this re-run's newest results couldn't be read, so it is not judged on older ones: ${e.message}`);
    process.exit(1);
  }
}
