// A machine that comes back (host.mjs back), and the backup it comes back from.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { usual } from './countries.mjs';
import { keptAs, pack, settingsAt } from './store.mjs';

const folder = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'comes-back-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

// Catches: a database put back to yesterday, with today's passwords and today's version beside it. Nothing starts then.
test('a machine put back to a minute gets the settings of that minute, and says what was decided since', (t) => {
  const root = folder(t);
  mkdirSync(join(root, '.env.d'));
  writeFileSync(join(root, '.env.d', 'svc-a.env'), 'PASSWORD=one\n');
  const store = {};
  const keep = (time, text) => {
    writeFileSync(join(root, '.env'), text);
    store[keptAs(root, new Date(time))] = pack(root);
  };
  keep('2027-01-01T10:00:00Z', 'SITE=a\nLIMIT=5\n');
  keep('2027-01-02T10:00:30Z', 'SITE=a\nLIMIT=7\n');
  writeFileSync(join(root, '.env.d', 'svc-a.env'), 'PASSWORD=two\n');
  keep('2027-01-03T10:00:00Z', 'SITE=a\nLIMIT=7\nNEW=x\n');
  const latest = pack(root);
  const at = (to) => settingsAt(latest, to, (name) => store[name]);
  const text = (one, file) => JSON.parse(one.text)[file].text;

  const second = at('2027-01-02 10:01');
  assert.equal(second.name, '2027-01-02T10-00-30-000Z');
  assert.equal(text(second, '.env'), 'SITE=a\nLIMIT=7\n');
  assert.equal(text(second, '.env.d/svc-a.env'), 'PASSWORD=one\n');
  assert.deepEqual(second.since, ['NEW', 'PASSWORD'], 'names, never a value');
  assert.equal(at('2027-01-02 10:00').name, '2027-01-01T10-00-00-000Z', 'a minute counts from its beginning');
  assert.equal(at('2026-12-31 09:00').name, '2027-01-01T10-00-00-000Z', 'before the first ones there are only the first');
  assert.equal(at('2027-01-04 09:00').text, latest);
  assert.equal(text(second, '.env.d/settings-kept.txt').trim().split('\n').length, 3, 'it still knows every one that lies there');
});

// Catches: one night without the store, and a day without a backup; on a Sunday a week without a full one.
test('a backup that failed is tried again a quarter of an hour later, and a full one stays due', (t) => {
  const dir = folder(t);
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  const stub = (name, text) => {
    writeFileSync(join(bin, name), `#!/bin/sh\n${text}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  // Sunday 3 January 2027, 19:16 UTC. Every sleep is a minute, and after eight hours the test is over.
  writeFileSync(join(dir, 'now'), String(Date.parse('2027-01-03T19:16:00Z') / 1000));
  stub('date', `exec /usr/bin/env -u PATH ${process.execPath} ${join(bin, 'clock.cjs')} ${join(dir, 'now')} "$@"`);
  writeFileSync(
    join(bin, 'clock.cjs'),
    `const [, , file, , format] = process.argv; const d = new Date(Number(require('fs').readFileSync(file, 'utf8')) * 1000); const iso = d.toISOString();
console.log({ '+%s': String(d / 1000), '+%Y-%m-%d': iso.slice(0, 10), '+%H%M': iso.slice(11, 16).replace(':', ''), '+%u': String(d.getUTCDay() || 7) }[format] ?? iso);`,
  );
  const passes = (minutes) => `now=$(cat ${dir}/now); echo $((now + 60)) > ${dir}/now; [ $((now + 60)) -lt ${minutes} ] || kill $PPID`;
  stub('sleep', passes(Date.parse('2027-01-03T20:10:00Z') / 1000));
  stub('psql', 'echo 0');
  stub('id', 'echo 70');
  // The store doesn't answer before 19:40.
  stub(
    'pgbackrest',
    `case "$*" in info*) echo '[{"backup":[{"timestamp":{"stop":${Date.parse('2027-01-02T19:17:00Z') / 1000}}}]}]' ;;
*backup*) echo "$(cat ${dir}/now) $*" >> ${dir}/asked; [ "$(cat ${dir}/now)" -ge ${Date.parse('2027-01-03T19:40:00Z') / 1000} ] ;; esac`,
  );
  const out = spawnSync('sh', [fileURLToPath(new URL('./backup.sh', import.meta.url)), 'watch'], {
    env: { PATH: `${bin}:${process.env.PATH}`, PGBACKREST_PG1_PATH: dir, METRICS_DIR: dir },
    encoding: 'utf8',
    timeout: 60_000,
  });
  const asked = readFileSync(join(dir, 'asked'), 'utf8').trim().split('\n');
  const when = asked.map((line) => new Date(Number(line.split(' ')[0]) * 1000).toISOString().slice(11, 16));
  assert.deepEqual(when, ['19:17', '19:32', '19:47'], `${out.stdout}${out.stderr}`);
  assert.ok(asked.every((line) => line.includes('--type=full')));
});

// Catches: a list in which a country that is refused here has hardly any addresses left, so that its people count as somebody else's.
test('a list of countries that forgets one that matters is not used', () => {
  const whole = [
    ['1.0.0.0/8', 'RU'],
    ['2.0.0.0/8', 'RU'],
    ['3.0.0.0/8', 'RU'],
    ['4.0.0.0/8', 'IR'],
    ['5.0.0.0/8', 'BY'],
    ['6.0.0.0/8', 'SY'],
    ['7.0.0.0/8', 'CU'],
    ['175.45.176.0/22', 'KP'],
    ['64.0.0.0/1', 'US'],
  ];
  assert.equal(usual(whole), whole);
  assert.throws(() => usual(whole.map(([block, country]) => [block, country === 'KP' ? 'DE' : country])), /too few addresses of KP/);
});
