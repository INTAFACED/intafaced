import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const REPO = process.cwd();
const SCAN = join(REPO, 'tooling', 'ci', 'custody-scan.mjs');

// Catches: the custody scan no longer failing when the vendored Java exchange tree (vendor/) returns; the scan
// reads the working tree it runs in and had no test, so a dropped or disabled vendor/ check stays green everywhere.
test('the scan fails when a vendor/ tree is back beside the code', () => {
  const root = mkdtempSync(join(tmpdir(), 'custody-scan-'));
  try {
    for (const entry of readdirSync(REPO)) {
      if (entry !== 'vendor' && entry !== '.git') symlinkSync(join(REPO, entry), join(root, entry));
    }
    mkdirSync(join(root, 'vendor'));
    const run = spawnSync(process.execPath, [SCAN], { cwd: root, encoding: 'utf8' });
    assert.equal(run.status, 1, run.stdout + run.stderr);
    assert.match(run.stderr, /\[vendored-tree-returned\] vendor\//);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

/** A small repository: one service on the Protocol Plane alone, one on two planes, one that holds money, and the package beneath the first. */
function scan(t, files) {
  const root = mkdtempSync(join(tmpdir(), 'custody-scan-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const row = (id, planes, custodial) =>
    `${id}: { id: '${id}', service: 'svc-${id}', planes: [${planes}], phase: '5', custodial: ${custodial} },`;
  const all = {
    'packages/config/src/modules.ts': [
      row('vault', "'protocol'", false),
      row('door', "'fiat', 'protocol'", false),
      row('bank', "'fiat'", true),
    ].join('\n'),
    'packages/kit/package.json': '{"name":"@intafaced/kit","dependencies":{"@intafaced/ledger-client":"1"}}',
    'services/svc-vault/package.json': '{"name":"@intafaced/svc-vault","dependencies":{"@intafaced/kit":"1"}}',
    'services/svc-vault/src/sums.ts': "import { add } from '@intafaced/ledger-client/money';",
    'services/svc-bank/src/post.ts': "import { deposit } from '@intafaced/ledger-client';",
    ...files,
  };
  for (const [file, text] of Object.entries(all)) {
    mkdirSync(join(root, dirname(file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  const run = spawnSync(process.execPath, [SCAN], { cwd: root, encoding: 'utf8' });
  return { status: run.status, said: run.stdout + run.stderr };
}

// Catches: a service that must never move anybody's money, which can after all, by a way of writing it that the scan doesn't know.
test('a service that is not custodial takes sums from the ledger client, and nothing else in any way', (t) => {
  const clean = scan(t, {});
  assert.equal(clean.status, 0, clean.said);
  const from = '@intafaced/ledger-client';
  for (const [file, text] of [
    ['services/svc-vault/src/a.ts', `import * as lc from '${from}';`],
    ['services/svc-vault/src/a.ts', `import lc from "${from}";`],
    ['services/svc-vault/src/a.ts', `const lc = await import('${from}');`],
    ['services/svc-vault/src/a.ts', `const lc = createRequire(import.meta.url)('${from}');`],
    ['services/svc-vault/src/a.ts', `import { aRecipeOfNextYear } from '${from}/recipes';`],
    ['services/svc-vault/src/a.ts', `export * from '${from}/post-recipe';`],
    ['services/svc-vault/src/a.ts', `import { post } from '../../../packages/ledger-client/src/http-client.js';`],
    ['services/svc-vault/src/a.ts', "await fetch(`${url}/trpc/ledger.post`, { method: 'POST' });"],
    ['services/svc-vault/src/a.ts', 'const go = ledger?.post;'],
    ...['js', 'mjs', 'cjs', 'mts', 'cts', 'jsx', 'tsx'].map((ending) => [
      `services/svc-vault/src/a.${ending}`,
      `import { deposit } from '${from}';`,
    ]),
    ['services/svc-vault/scripts/a.mjs', `import { deposit } from '${from}';`],
    ['services/svc-door/src/a.ts', `import { deposit } from '${from}';`],
    ['packages/kit/src/index.ts', `export { deposit } from '${from}';`],
    ['packages/kit/contracts/Vault.sol', 'function sweep(address to) external onlyOwner { }'],
    ['crates/svc-vault/src/main.rs', 'let secret = env.str("INTERNAL_SERVICE_SECRET");'],
    ['crates/svc-door/src/main.rs', 'client.post_recipe(x)'],
  ]) {
    const { status, said } = scan(t, { [file]: text });
    assert.equal(status, 1, `${file}: ${text}\n${said}`);
    assert.ok(said.includes(file), said);
  }
});
