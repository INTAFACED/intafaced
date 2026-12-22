// Temporary: turns the old tests into the kept ones, on the same product code.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { gunzipSync } from 'node:zlib';
export function overlay(PM, ROOT) {
  for (const f of readFileSync(join(PM, 'kept-delete.txt'), 'utf8').split('\n').filter(Boolean)) rmSync(join(ROOT, f), { force: true });
  for (const [f, text] of Object.entries(JSON.parse(gunzipSync(readFileSync(join(PM, 'kept.json.gz'))).toString()))) {
    mkdirSync(dirname(join(ROOT, f)), { recursive: true });
    writeFileSync(join(ROOT, f), text);
  }
}

// Both sets in one checkout: a shortened test file stands beside the old one under its own name.
export function beside(PM, ROOT) {
  const names = [];
  for (const [f, text] of Object.entries(JSON.parse(gunzipSync(readFileSync(join(PM, 'kept.json.gz'))).toString()))) {
    if (!/\.test\.tsx?$/.test(f)) continue;
    const to = f.replace(/\.test\.(tsx?)$/, '.pmkept.test.$1');
    writeFileSync(join(ROOT, to), text);
    names.push(to.replace(/^apps\/customer\//, ''));
  }
  const list = join(ROOT, 'apps/customer/scripts/clock-readers.json'),
    j = JSON.parse(readFileSync(list, 'utf8'));
  writeFileSync(list, JSON.stringify({ ...j, files: [...j.files, ...names] }));
}
