import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { scanSource, scanTree } from './no-visible-test-ui.mjs';
import { GATES } from './gates.mjs';

const SCRIPT = join(process.cwd(), 'tooling', 'ci', 'no-visible-test-ui.mjs');

function makeTree(files) {
  const root = mkdtempSync(join(tmpdir(), 'no-visible-test-ui-'));
  for (const [rel, content] of Object.entries(files)) {
    const full = join(root, rel);
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, content);
  }
  return { root, done: () => rmSync(root, { recursive: true, force: true }) };
}

// Catches: re-introducing customer-visible TEST badges, pills, banners or copy in apps/customer or APP shell (project-state decision PR #4930, project-state decision PR #4936)
test('fails when customer UI re-introduces visible TEST text, badges or copy (project-state decision PR #4930, project-state decision PR #4936)', () => {
  const jsxBadge = scanSource('apps/customer/src/features/home/Badge.tsx', 'export const B = () => <span>TEST</span>;\n');
  assert.equal(jsxBadge.length, 1);
  assert.equal(jsxBadge[0].kind, 'jsx-text');

  const jsxExpr = scanSource(
    'apps/customer/src/features/more/Row.tsx',
    'export const R = ({ test }: { test: boolean }) => <span>{test ? "TEST " : ""}USDC</span>;\n',
  );
  assert.equal(jsxExpr.length, 1);
  assert.equal(jsxExpr[0].kind, 'string-literal');

  const tpl = scanSource('apps/customer/src/features/protocol/Amt.tsx', 'export const f = (n: string) => `TEST ${n} USDC`;\n');
  assert.equal(tpl.length, 1);
  assert.equal(tpl[0].kind, 'template-literal');

  const copy = scanSource(
    'apps/customer/src/features/developers/sandbox/sandbox-copy.ts',
    "export const c = defineCopy('s', { fundsHeading: 'TEST funds', balanceLabel: 'Sandbox balance (TEST)' });\n",
  );
  assert.equal(copy.length, 2);

  const shellBar = scanSource(
    'packages/ui/src/app/components/shell.tsx',
    'export function TestBar() { return <div><b>TEST network</b></div>; }\n',
  );
  assert.equal(shellBar.length, 1);
});

// Catches: "test network" said without the capitals, which stood on the beta while this check was green (project-state decision PR #4936)
test('flags every way to say "test network", and lets a signature word that is never drawn through (project-state decision PR #4936)', () => {
  const said = (text, rel = 'apps/customer/src/features/money/copy.ts') =>
    scanSource(rel, `export const c = { a: ${JSON.stringify(text)} };\n`);
  for (const text of [
    'Arbitrum Sepolia test network',
    'Hyperliquid testnet',
    'Testnet only.',
    'Sandbox venue: simulated figures.',
    'un réseau de test',
    'una red de prueba',
  ])
    assert.equal(said(text).length, 1, text);
  for (const text of ['Arbitrum Sepolia', 'Try it in the sandbox first', 'the latest networks']) assert.deepEqual(said(text), [], text);
  const wire = 'apps/customer/src/features/protocol/embedded-wallet/TradingSession.tsx';
  assert.deepEqual(said('Testnet', wire), []);
  assert.equal(said('Testnet only.', wire).length, 1);
});

// Catches: false-positive blocking of backend/env real-money isolation markers (project-state decision PR #4930, project-state decision PR #4936)
test('passes hidden data-money-mode="test", VITE_MONEY, isTestBuild(), protocol checks and regex stripping (project-state decision PR #4930, project-state decision PR #4936)', () => {
  const clean = scanSource(
    'apps/customer/src/features/protocol/Wallet.tsx',
    [
      'export const Marker = () => <div id="local-test-stack-banner" hidden aria-hidden="true" data-money-mode="test" data-testid="venue-test" />;',
      "export const isSim = (d: { name: string }) => d.name === 'INTAFACED TEST venue simulator';",
      "export const mode = (env: Record<string, string>) => (env.VITE_MONEY === 'real' ? 'real' : 'test');",
      'export const cleanMethod = (m: string) => m.replace(/^TEST-/, "");',
      'export const isTestBuild = () => true;',
      "export type Wire = { label: 'TEST' };",
    ].join('\n'),
  );
  assert.deepEqual(clean, []);
});

// Catches: empty-denominator silent pass if customer UI source tree is missing (project-state decision PR #4936)
test('refuses an empty tree instead of passing over zero scanned files (project-state decision PR #4936)', () => {
  const tree = makeTree({});
  try {
    const res = spawnSync(process.execPath, [SCRIPT, '--root', tree.root], { encoding: 'utf8' });
    assert.equal(res.status, 1);
    assert.match(res.stderr, /NO VISIBLE TEST UI FAILED — 0 customer UI files were scanned\. NOTHING WAS SCANNED\./);
  } finally {
    tree.done();
  }
});

// Catches: CLI exit code regression on planted visible TEST vs clean customer UI (project-state decision PR #4936)
test('CLI exits 1 on a planted visible TEST string and exits 0 on clean customer UI (project-state decision PR #4936)', () => {
  const dirty = makeTree({
    'apps/customer/src/features/home/Banner.tsx': 'export const Banner = () => <p>25 TEST USDC is on its way</p>;\n',
  });
  const clean = makeTree({
    'apps/customer/src/features/home/Banner.tsx': 'export const Banner = () => <p data-money-mode="test">25 USDC is on its way</p>;\n',
  });
  try {
    const bad = spawnSync(process.execPath, [SCRIPT, '--root', dirty.root], { encoding: 'utf8' });
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /no-visible-test-ui FAILED/);

    const good = spawnSync(process.execPath, [SCRIPT, '--root', clean.root], { encoding: 'utf8' });
    assert.equal(good.status, 0, good.stderr);
    assert.match(good.stdout, /no-visible-test-ui clean/);
    assert.equal(scanTree(clean.root).findings.length, 0);
  } finally {
    dirty.done();
    clean.done();
  }
});

// Catches: un-wired guard dropped from Doctrine gates (project-state decision PR #4936)
test('no-visible-test-ui gate is registered in tooling/ci/gates.mjs (project-state decision PR #4936)', () => {
  const entry = GATES.find((g) => g.id === 'no-visible-test-ui');
  assert.ok(entry, 'GATES must register no-visible-test-ui');
  assert.equal(entry.script, 'tooling/ci/no-visible-test-ui.mjs');
});
