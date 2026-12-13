import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { countOf } from '../count-rule.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const OXLINT = join(ROOT, 'node_modules', '.bin', 'oxlint');
const skip = !existsSync(OXLINT) && 'no node_modules';

function lint(files) {
  const config = JSON.parse(readFileSync(join(ROOT, '.oxlintrc.json'), 'utf8'));
  const dir = mkdtempSync(join(tmpdir(), 'garden-hold-release-'));
  try {
    writeFileSync(join(dir, '.oxlintrc.json'), JSON.stringify({ ...config, jsPlugins: config.jsPlugins.map((p) => join(ROOT, p)) }));
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), text);
    }
    let out = '';
    try {
      out = execFileSync(OXLINT, ['-c', '.oxlintrc.json', '--format', 'json', ...Object.keys(files)], { cwd: dir, encoding: 'utf8' });
    } catch (e) {
      out = String(e.stdout ?? '');
    }
    return JSON.parse(out).diagnostics ?? [];
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const SERVICE = 'services/svc-trade/src/spot/trade-service.ts';
const SEEDS = 'services/svc-trade/src/mm/seed-market.ts';
const OTHER = 'services/svc-trade/src/algo/stop.ts';
const DOOR = 'services/svc-trade/src/spot/trade-service/hold-release.ts';

// Catches: a mass cancel released the hold while a matched fill was still unwritten, and a seed cancel still could: each posted the release itself.
test('an order hold released outside its door fires, by recipe name or by recipe function, and the door itself does not', { skip }, () => {
  const diagnostics = lint({
    [SERVICE]:
      'export const close = (svc: { ledger: { post(r: unknown): unknown } }, recipes: { orderHoldRelease(i: unknown): unknown }, order: unknown) => svc.ledger.post(recipes.orderHoldRelease(order));\n',
    [SEEDS]: "export const call = { recipe: 'marketMakerOrderHoldRelease', input: {} };\n",
    [DOOR]: "export const call = { recipe: 'orderHoldRelease', input: {} };\n",
    'services/svc-trade/src/spot/holds.test.ts': "export const call = { recipe: 'orderHoldRelease', input: {} };\n",
    [OTHER]: "import { offEngineReleaseCall } from '../spot/trade-service/hold-release.js';\nexport const go = offEngineReleaseCall;\n",
  });
  const { files } = countOf(diagnostics, 'garden/hold-release-door');
  assert.deepEqual(files, { [OTHER]: 1, [SEEDS]: 1, [SERVICE]: 1 });
  for (const d of diagnostics.filter((x) => x.code === 'garden(hold-release-door)'))
    assert.match(d.message, /close the order through `finalize`/u);
});
