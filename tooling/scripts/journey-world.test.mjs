import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JOURNEY_DIR, WORLD, declaredWorld, directWorld, fileWorld, helperWorld, scan } from './journey-world.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const REAL = path.join(ROOT, JOURNEY_DIR);
const SCRIPT = path.join(ROOT, 'tooling/scripts/journey-world.mjs');

function plant(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'journey-world-'));
  for (const f of fs.readdirSync(REAL).filter((f) => f.endsWith('.mjs') && !f.endsWith('.pw.mjs')))
    fs.copyFileSync(path.join(REAL, f), path.join(dir, f));
  for (const [name, src] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), src);
  return dir;
}
const real = (name) => fs.readFileSync(path.join(REAL, name), 'utf8');
const withLine = (src, line) => src.replace(/^\/\/ World: .*$/m, line);
const run = (dir) => spawnSync(process.execPath, [SCRIPT, '--dir', dir], { encoding: 'utf8' });

test('every real journey file declares at least what it changes, and the CLI passes', () => {
  const rows = scan(REAL);
  assert.ok(rows.length > 100, `found ${rows.length} journey files`);
  const bad = rows.filter((r) => r.error || r.declared === null || r.missing.length);
  assert.deepEqual(
    bad.map((r) => `${r.file}: ${r.error ?? r.missing.join(',')}`),
    [],
  );
  const cli = run(REAL);
  assert.equal(cli.status, 0, cli.stderr);
});

test('planted: the run-1247 leak (#7539). One file rests a bid and holds the maker, the next restarts the maker; undeclared, both fail', () => {
  const dir = plant({
    'J-derivatives-04-custodial.pw.mjs': withLine(real('J-derivatives-04-custodial.pw.mjs'), '// World: none'),
    'J-derivatives-02-custodial.pw.mjs': withLine(real('J-derivatives-02-custodial.pw.mjs'), '// World: book, gates'),
    'J-cex-spot-10-custodial.pw.mjs': real('J-cex-spot-10-custodial.pw.mjs'),
  });
  const rows = Object.fromEntries(scan(dir).map((r) => [r.file, r]));
  assert.deepEqual(rows['J-derivatives-04-custodial.pw.mjs'].missing.sort(), ['book', 'market']);
  assert.deepEqual(rows['J-derivatives-02-custodial.pw.mjs'].missing.sort(), ['market', 'restart']);
  assert.deepEqual(rows['J-cex-spot-10-custodial.pw.mjs'].missing, []);
  const cli = run(dir);
  assert.equal(cli.status, 1);
  assert.match(cli.stderr, /J-derivatives-04-custodial\.pw\.mjs: changes (?:book, market|market, book) but does not declare it/);
  assert.match(
    cli.stderr,
    /J-derivatives-02-custodial\.pw\.mjs: changes .*market.*restart|J-derivatives-02-custodial\.pw\.mjs: changes .*restart.*market/,
  );
  const fixed = plant({
    'J-derivatives-04-custodial.pw.mjs': real('J-derivatives-04-custodial.pw.mjs'),
    'J-derivatives-02-custodial.pw.mjs': real('J-derivatives-02-custodial.pw.mjs'),
    'J-cex-spot-10-custodial.pw.mjs': real('J-cex-spot-10-custodial.pw.mjs'),
  });
  assert.equal(run(fixed).status, 0);
});

test('planted: a file with no World line fails, naming the line it needs', () => {
  const dir = plant({ 'J-planted-01.pw.mjs': "import { restartWith } from './stack.mjs';\nrestartWith('trade', 'X', false);\n" });
  const cli = run(dir);
  assert.equal(cli.status, 1);
  assert.match(cli.stderr, /J-planted-01\.pw\.mjs: no "\/\/ World:" line; it needs: \/\/ World: restart/);
});

test('each shared part is found directly, through a computed subcommand, and through the screens', () => {
  assert.deepEqual([...directWorld("tool('local-test-market.mjs', 'move', 'BTC/USDT', '+1%')")], ['market']);
  assert.deepEqual([...directWorld("tool('local-test-market.mjs', cmd)")], ['market']);
  assert.deepEqual([...directWorld("tool('local-test-stack.mjs', 'restart', 'trade')")], ['restart']);
  assert.deepEqual([...directWorld("tool('local-test-stack.mjs', what, 'trade')")].sort(), ['restart', 'stack']);
  assert.deepEqual([...directWorld("tool('local-test-stack.mjs', 'age-addresses')")], ['stack']);
  assert.deepEqual([...directWorld("await toolAwaited('local-test-stack.mjs', 'start', '--only', 'ops')")], ['restart']);
  assert.deepEqual([...directWorld("tool('local-test-gates.mjs', 'risk', 'BTC/USDT')")], ['gates']);
  assert.deepEqual([...directWorld("tool('local-test-gates.mjs', 'posting-freeze', 'on')")], ['freeze']);
  assert.deepEqual([...directWorld("tool('local-test-chain.mjs', 'gate', 'closed')")], ['gates']);
  assert.deepEqual([...directWorld("await me.post('/api/v1/orders', { symbol })")], ['book']);
  assert.deepEqual([...directWorld('await me.post(`/api/v1/futures/orders/split`, body)')], ['book']);
  assert.deepEqual([...directWorld("await page.getByRole('button', { name: 'Sell BTC' }).click();")], ['book']);
  assert.deepEqual([...directWorld("await confirm.getByRole('button', { name: 'Confirm open long' }).dblclick();")], ['book']);
  assert.deepEqual([...directWorld("await call('POST', '/api/v1/bots/grid', body)")], ['book']);
  assert.deepEqual([...directWorld("await withKey(key, { method: 'POST', path: '/api/v1/algo', body })")], ['book']);
  assert.deepEqual([...directWorld("await me.post('/api/v1/orders/batch', [a, b])")], ['book']);
  assert.deepEqual(
    [...directWorld("const res = await fetch(`${EDGE}/api/v1/orders`, {\n    method: 'POST',\n    headers,\n    body,\n  });")],
    ['book'],
  );
  assert.deepEqual([...directWorld('await fetch(\'http://127.0.0.1:14500/api/v1/bots/grid\', { method: "POST", body })')], ['book']);
  assert.deepEqual([...directWorld('await client.post(`${EDGE}/api/v1/futures/orders`, body)')], ['book']);
  assert.deepEqual([...directWorld("await call('POST', `${EDGE}/api/v1/algo`, body)")], ['book']);
  assert.deepEqual([...directWorld("const name = side === 'buy' ? 'Confirm buy' : 'Confirm sell';")], ['book']);
  assert.deepEqual([...directWorld("tool('local-test-gates.mjs', which, 'on')")].sort(), ['freeze', 'gates']);
  assert.deepEqual([...directWorld("tool('local-test-market.mjs', 'ensure')")], ['market']);
  assert.deepEqual([...directWorld('tool("local-test-market.mjs", "stop")')], ['market']);
  assert.deepEqual([...directWorld("tool(`local-test-market.mjs`, 'move', 'BTC/USDT', '+7%')")], ['market']);
  assert.deepEqual([...directWorld('tool("local-test-market.mjs", "status")')], []);
  assert.deepEqual([...directWorld('tool("local-test-gates.mjs", "posting-freeze", "on")')], ['freeze']);
  assert.deepEqual(
    [...directWorld("execFileSync(process.execPath, [path.join(ROOT, 'tooling/scripts/local-test-seed.mjs'), 'age-loan'])")],
    ['stack'],
  );
  assert.deepEqual([...directWorld("import { LOCAL_TEST_DEVICE_KEY } from '../../../../tooling/scripts/local-test-device.mjs';")], []);
  assert.deepEqual([...directWorld("await expect(page.getByRole('button', { name: 'Open long' })).toBeVisible();")], []);
  assert.deepEqual([...directWorld("await me.get('/api/v1/orders/open?symbol=BTC%2FUSDT')")], []);
  assert.deepEqual([...directWorld("await fetch(`${EDGE}/api/v1/orders/open`, { headers }); await page.goto('/x');")], []);
  assert.deepEqual([...directWorld("await fetch(`${EDGE}/api/v1/orders`, { method: 'GET', headers });")], []);
  assert.deepEqual(
    [...directWorld("tool('local-test-gates.mjs', 'verify'); tool('local-test-stack.mjs', 'fund', email, 'USDT', '10')")],
    [],
  );
});

test('a helper passes on what the helpers it calls change, however deep', () => {
  const dir = plant({
    'deep.mjs': [
      "import { tool } from './stack.mjs';",
      'export function bottom() {',
      "  return tool('local-test-market.mjs', 'stop');",
      '}',
      'export async function middle() {',
      '  await bottom();',
      '}',
      'export const top = async () => {',
      '  await middle();',
      '};',
      'export function bystander() {',
      '  return 1;',
      '}',
      'export function openDesk() {',
      '  return 1;',
      '}',
    ].join('\n'),
  });
  const helpers = helperWorld(dir);
  assert.deepEqual([...helpers.get('top')], ['market']);
  assert.deepEqual([...helpers.get('bystander')], []);
  assert.deepEqual([...fileWorld('await top();', helpers)], ['market']);
  assert.deepEqual([...fileWorld('await bystander();', helpers)], []);
  assert.ok(helpers.get('openDesk').has('book'), 'a harmless openDesk does not hide the one that places orders');
});

test('the World line: none, known parts only, and none never mixed with a part', () => {
  assert.deepEqual([...declaredWorld('// World: none\n')], []);
  assert.deepEqual([...declaredWorld('// World: book, restart\n')], ['book', 'restart']);
  assert.equal(declaredWorld('// world: none\n'), null);
  assert.throws(() => declaredWorld('// World: weather\n'), /unknown world part/);
  assert.throws(() => declaredWorld('// World: none, book\n'), /unknown world part/);
  assert.deepEqual(Object.keys(WORLD), ['book', 'market', 'restart', 'freeze', 'gates', 'stack']);
});
