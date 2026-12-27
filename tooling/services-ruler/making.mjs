// How long the one file per server takes to make, which files ask where they are, and what renaming is put right.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const REPO = process.cwd();
const app = (file) => import(pathToFileURL(path.resolve(REPO, file)).href);
const { fastEmitProjects, listWorkspacePackageDirs } = await app('tooling/scripts/fast-emit-ts.mjs');
const one = await app('tooling/scripts/one-file.mjs');
const servers = ['edge', 'identity', 'trade', 'notify', 'support', 'ops', 'protocol', 'indexer', 'ws'].map((n) => `services/svc-${n}`);
let from = Date.now();
await fastEmitProjects(REPO, [...listWorkspacePackageDirs(REPO), ...servers]);
console.log('emit', Date.now() - from, 'ms');
const built = [...servers, 'packages/venue-practice'].map((d) => path.join(REPO, d, 'dist', 'index.js'));
const home = path.join(REPO, 'node_modules', '.cache', 'intafaced-one-file');
for (let i = 0; i < 4; i++) {
  from = Date.now();
  const cpu = process.cpuUsage();
  const key = one.oneFileKey(REPO, [String(i)]);
  console.log(await one.makeOneFiles({ repo: REPO, key, built }), Date.now() - from, 'ms, of it in this process', Math.round((process.cpuUsage(cpu).user + process.cpuUsage(cpu).system) / 1000));
  if (i === 0) {
    console.log(JSON.parse(fs.readFileSync(path.join(home, key, 'made.json'), 'utf8')).own.length);
    const files = [...fs.readdirSync(path.join(home, 'shared')).map((f) => path.join(home, 'shared', f)), ...built.map((f) => one.oneFileOf(REPO, key, f))];
    for (const f of files) for (const m of fs.readFileSync(f, 'utf8').matchAll(/^.*static \{ if \(this\.name.*$/gm)) console.log(path.basename(f), m[0].trim().slice(0, 200));
    console.log(files.length, 'files', files.reduce((s, f) => s + fs.statSync(f).size, 0) / 1e6, 'MB');
  }
}
