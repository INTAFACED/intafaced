import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const script = join(root, 'tooling/ci/app-values.mjs');
const TOKENS = 'packages/ui/src/app/app.css';
const PLANTED_TOKENS = "[data-system='app'] {\n  --app-key: var(--lit-primary-bg);\n  --app-t-body: 15px;\n}\n";
const PLANTED_PART = '.app-num {\n  font-size: var(--app-t-body);\n  color: #A6D94E;\n  font-size: 14px;\n}\n';
const PARTS = 'packages/ui/src/app/components/parts.css';

const check = (cwd) => {
  const r = spawnSync(process.execPath, [script], { cwd, encoding: 'utf8' });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
};

function tree(files) {
  const dir = mkdtempSync(join(tmpdir(), 'app-values-'));
  const all = { [TOKENS]: PLANTED_TOKENS, ...files };
  for (const [p, text] of Object.entries(all)) {
    mkdirSync(dirname(join(dir, p)), { recursive: true });
    writeFileSync(join(dir, p), text);
  }
  execFileSync('git', ['init', '-q'], { cwd: dir });
  return dir;
}

const findings = (out) => out.split('\n').filter((l) => l.startsWith('::error'));

// Catches: a colour literal or a raw font size in an APP part passing CI (#15046); the check is new, and types, lint and
// look-drift (which judges only apps/customer and the lit kit) do not read packages/ui/src/app.
test('fails on a planted #A6D94E and a planted font-size: 14px, naming each line', () => {
  const { status, out } = check(tree({ [PARTS]: PLANTED_PART }));
  assert.equal(status, 1, out);
  assert.deepEqual(findings(out), [
    `::error file=${PARTS},line=3::app-values: colour literal: color: #A6D94E`,
    `::error file=${PARTS},line=4::app-values: font size not a token: font-size: 14px`,
  ]);
});

// Catches: a first letter as a logo, a number written by the screen itself, or a market shown by its raw code on a customer
// screen passing CI, as on the Home of 12 December (#15321). The owner's yes is project-state decision PR #4818.
const SCREEN = 'apps/customer/src/features/home/screen/HomeRail.tsx';
test('fails on a hand-made logo, a hand-formatted number and a raw market code, naming the part to use', () => {
  const { status, out } = check(
    tree({
      [SCREEN]: [
        "import { Row } from '@intafaced/ui/app';",
        'export const Line = ({ p }) => (',
        '  <Row',
        '    lead={p.symbol.slice(0, 1)}',
        '    name={p.symbol}',
        '    value={fmtUsd(p.value)}',
        '    note={p.change.toFixed(1)}',
        '  />',
        ');',
        '',
      ].join('\n'),
    }),
  );
  assert.equal(status, 1, out);
  assert.deepEqual(
    findings(out).map((l) => l.slice('::error file='.length)),
    [
      `${SCREEN},line=4::app-values: hand-made logo or letter: use <Coin asset={…}> from @intafaced/ui/app: lead={p.symbol.slice(0, 1)}`,
      `${SCREEN},line=5::app-values: raw market code shown as a name: use marketName from apps/customer/src/data/market-name.ts: name={p.symbol}`,
      `${SCREEN},line=6::app-values: number formatted outside the number part: use num from apps/customer/src/data/figures.ts: value={fmtUsd(p.value)}`,
      `${SCREEN},line=7::app-values: number formatted outside the number part: use num from apps/customer/src/data/figures.ts: note={p.change.toFixed(1)}`,
    ],
  );
});

// Catches: the check refusing the parts themselves (a row keyed by its raw code) or a trading-desk file it does not judge, which
// would turn every later pull request red; nothing else runs this check on a small tree.
test('passes the same screen drawn with the parts, and leaves a screen outside the APP system alone', () => {
  const parts = [
    "import { Coin, Row } from '@intafaced/ui/app';",
    "import { marketCoin, marketName, num } from '../../../data';",
    'export const Line = ({ p }) => (',
    '  <Row key={p.symbol} lead={<Coin asset={marketCoin(p.symbol)} />} name={marketName(p.symbol)} value={num.money(p.value)} />',
    ');',
  ].join('\n');
  const { status, out } = check(
    tree({ [SCREEN]: parts, 'apps/customer/src/features/trade/Desk.tsx': 'export const x = fmtUsd(p.value);\n' }),
  );
  assert.equal(status, 0, out);
});
