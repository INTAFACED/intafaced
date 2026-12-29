import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { stripVTControlCharacters } from 'node:util';
const [part, parts] = process.argv.slice(2).map(Number);
const all = JSON.parse(readFileSync(new URL('./faults.json', import.meta.url), 'utf8'));
let missed = 0;
const run = () =>
  spawnSync('node_modules/.bin/vitest', ['run', 'src/second-books.property.test.ts', 'src/owed.test.ts', 'src/practice.test.ts'], {
    cwd: 'packages/venue-practice',
    encoding: 'utf8',
    env: { ...process.env },
  });
const clean = run();
if (clean.status !== 0) {
  console.log(clean.stdout.slice(-4000));
  throw new Error('red without any fault');
}
for (const [i, { name, file, find, put }] of all.entries()) {
  if (i % parts !== part) continue;
  const path = `packages/venue-practice/src/${file}`;
  const good = readFileSync(path, 'utf8');
  if (good.split(find).length !== 2) throw new Error(`${name}: not there once`);
  writeFileSync(
    path,
    good.replace(find, () => put),
  );
  const { status, stdout: told, stderr } = run();
  const raw = told + stderr;
  const stdout = stripVTControlCharacters(raw);
  writeFileSync(path, good);
  // Seen only when the books disagree, not when the fault keeps the file from loading.
  const days = new Set(stdout.match(/FAIL .*> day \d+/g) ?? []).size;
  const cases = new Set(stdout.match(/FAIL .*(?:owed|practice)\.test\.ts.*/g) ?? []).size;
  const seen = status !== 0 && days + cases > 0;
  if (!seen) missed += 1;
  console.log(
    `RESULT ${seen ? 'SEEN' : 'MISSED'} | ${name} | ${days} of 6 days red, ${cases} cases by hand red | ${(stdout.match(/\w*Error: .*/) ?? [''])[0].slice(0, 160)}`,
  );
}
process.exit(missed ? 1 : 0);
