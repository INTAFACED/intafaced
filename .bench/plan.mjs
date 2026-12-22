// which files old and new main would run, with their custody
import fs from 'node:fs';
import path from 'node:path';
const [, , oldRoot, newRoot] = process.argv;
const out = {};
for (const [k, r] of [
  ['old', oldRoot],
  ['new', newRoot],
]) {
  process.chdir(r);
  const sh = await import(path.join(r, 'tooling/scripts/journey-shards.mjs'));
  const cu = await import(path.join(r, 'tooling/scripts/launch-custody.mjs'));
  const all = sh.journeyFiles('apps/customer/tests/real-app');
  const files = sh.launchFiles(all);
  const ids = cu.readLaunchJourneyIds();
  out[k] = new Map(files.map((f) => [f, cu.fileCustody(f, ids)]));
  console.log(
    k,
    'all',
    all.length,
    'main runs',
    files.length,
    'order1 ids',
    ids.size,
    'custody on',
    [...out[k]].filter(([, c]) => c === 'on').length,
  );
}
console.log(
  'only old',
  [...out.old.keys()].filter((f) => !out.new.has(f)),
  'only new',
  [...out.new.keys()].filter((f) => !out.old.has(f)),
  'custody differs',
  [...out.old].filter(([f, c]) => out.new.has(f) && out.new.get(f) !== c),
);
