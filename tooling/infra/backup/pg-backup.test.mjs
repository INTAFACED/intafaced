// tooling-tests: first.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { imageFiles } from './image-files.mjs';
// TEMPORARY MEASUREMENT (never merged)
const m = mkdtempSync('/dev/shm/cost-');
const e = `podman --root ${m}/root --runroot ${m}/run --tmpdir ${m}/tmp`;
mkdirSync(join(m, 'layers'));
const pg = await imageFiles('postgres:16-alpine');
await pg.download([pg.layers[0]], join(m, 'layers'));
const a = join(m, 'layers', pg.layers[0].digest.slice(7));
const said = [];
const time = (name, line) => {
  const r = spawnSync('bash', ['-c', `TIMEFORMAT='%R wall %U user %S sys'; time { ${line}; } >/dev/null`], { encoding: 'utf8' });
  said.push(`${name}: ${r.stderr.trim().split('\n').slice(-2).join(' / ')}`);
};
const alone = '--network none --cgroups disabled';
time('version', `${e} --version`);
time('info first', `${e} info`);
time('info again', `${e} info`);
time('import', `${e} import -q ${a} localhost/b:1`);
time('import uncompressed', `gzip -dc ${a} > ${m}/plain.tar; ${e} import -q ${m}/plain.tar localhost/b:2`);
time('run true', `${e} run --rm ${alone} localhost/b:1 true`);
time('run true again', `${e} run --rm ${alone} localhost/b:1 true`);
time('run true, no logs', `${e} --events-backend none run --rm --log-driver none --no-hosts --no-hostname ${alone} localhost/b:1 true`);
time(
  'run true, more shared',
  `${e} --events-backend none run --rm --log-driver none --security-opt seccomp=unconfined --security-opt label=disable ${alone} localhost/b:1 true`,
);
time('unshare rm', `${e} unshare rm -rf ${m}`);
test('AB a COST ' + said.join(' | '), () => assert.fail('PROBE measured'));
