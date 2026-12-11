/**
 * Tests for the React customer + invitation fabricated-money gate (#4571).
 *
 * Imports `./gates.mjs` (not `./fabricated-money-scan.mjs`) at the top level so the base-run check
 * (`bug-test-base.mjs`) loads this file on `main` and observes the registration assertion fail cleanly.
 *
 * Run: node --test tooling/ci/fabricated-money-scan.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { GATES } from './gates.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..', '..');
const SCRIPT = join(HERE, 'fabricated-money-scan.mjs');

async function loadScan() {
  assert.ok(existsSync(SCRIPT), 'tooling/ci/fabricated-money-scan.mjs must exist');
  return import('./fabricated-money-scan.mjs');
}

function makeTree(files) {
  const root = mkdtempSync(join(tmpdir(), 'fabricated-money-test-'));
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(root, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  }
  return {
    root,
    run() {
      return spawnSync(process.execPath, [SCRIPT], { cwd: root, encoding: 'utf8' });
    },
    done() {
      rmSync(root, { recursive: true, force: true });
    },
  };
}

const GOOD_TREE = {
  'apps/customer/src/screens/LiveBalance.tsx': `
    import React from 'react';
    // Comments mentioning $12,468.50 or 0.00 are not rendered markup.
    const ADDR_RE = /^[A-Za-z0-9]{1,128}$/;
    export function LiveBalance({ formatted, tickSize }: { formatted: string; tickSize: string | null }) {
      const safeTick = tickSize ?? null;
      const zeroTick = tickSize ?? '0';
      return (
        <section style={{ opacity: '0.85', width: '12.50rem' }} data-testid="balance-0.01">
          <svg viewBox="0 0 100 100"><path d="M0.12 0.34 L10.00 20.00" fillOpacity="0.18" /></svg>
          <input placeholder="203.0.113.10" />
          <p>{formatted}</p>
          <span>{ADDR_RE.test(formatted) ? safeTick : zeroTick}</span>
          <small>TEST. 1 BTC = 65,000.00 USDT</small>
        </section>
      );
    }
  `,
  'apps/customer/src/screens/PreviewOnly.tsx': `
    import React from 'react';
    const SAMPLE_LEVELS: ReadonlyArray<{ price: string; size: string }> = [
      { price: '100.30', size: '1.5' },
      { price: '99.80', size: '3.1' },
    ];
    export function DomPreview() {
      return (
        <section>
          <TestTag />
          {SAMPLE_LEVELS.map((r) => <div key={r.price}>{r.price}</div>)}
        </section>
      );
    }
  `,
  'apps/customer/src/screens/LiveBalance.test.tsx': `
    // Unit test fixtures may carry arbitrary money figures.
    export const FIXTURE = { balance: '$12,468.50', price: '68412.50' };
  `,
  'apps/invitation/src/main.tsx': `
    import React from 'react';
    export function Review({ amount }: { amount: string }) {
      return <p>{amount}</p>;
    }
  `,
};

test('fabricated-money gate is registered in tooling/ci/gates.mjs and exists on disk', () => {
  const entry = GATES.find((g) => g.id === 'fabricated-money');
  assert.ok(entry, 'GATES must register a fabricated-money guard for apps/customer and apps/invitation (#4571)');
  assert.equal(entry.script, 'tooling/ci/fabricated-money-scan.mjs');
  assert.ok(existsSync(join(REPO, entry.script)), `${entry.script} must exist`);
});

test('passes on the real repository and scans both apps/customer/src and apps/invitation/src', async () => {
  await loadScan();
  const r = spawnSync(process.execPath, [SCRIPT], { cwd: REPO, encoding: 'utf8' });
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.match(
    r.stdout,
    /✓ fabricated-money — \d+ production file\(s\) scanned \(apps\/customer\/src: [1-9]\d*, apps\/invitation\/src: [1-9]\d*\)/,
  );
});

test('passes on a known-good synthetic tree with dynamic values, inline TEST labels, and <TestTag /> local previews', async () => {
  await loadScan();
  const tree = makeTree(GOOD_TREE);
  try {
    const r = tree.run();
    assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
    assert.match(r.stdout, /✓ fabricated-money — 3 production file\(s\) scanned/);
  } finally {
    tree.done();
  }
});

test('fails on planted unlabelled literal money in rendered JSX text, multiline JSX, props, and expressions', async () => {
  const { scanSource } = await loadScan();

  const cases = [
    ['currency in JSX text', 'export const A = () => <span>$12,468.50</span>;'],
    ['thousands group in JSX text', 'export const A = () => <td>68,412.50</td>;'],
    ['two decimals in JSX text', 'export const A = () => <p>0.84 BTC</p>;'],
    ['multiline JSX text', 'export const A = () => (\n  <p>\n    $9,218.50\n  </p>\n);'],
    ['JSX string prop', 'export const A = () => <HeroFigure value="12468.50" />;'],
    ['JSX currency prop', 'export const A = () => <Amount display="$3,250.00" />;'],
    ['JSX child expression string', "export const A = () => <span>{'$9,218.50'}</span>;"],
    ['JSX child expression before trailing text', "export const A = ({ ok, live }: any) => <p>{ok ? live : '$500.00'} USD</p>;"],
    ['JSX compound money prop expression', "export const A = ({ live }: any) => <HeroFigure value={live ?? '$12,468.50'} />;"],
    ['unallowlisted 0.00 prop', 'export const A = () => <HeroFigure value="0.00" />;'],
  ];

  for (const [label, code] of cases) {
    const hits = scanSource(code, 'apps/customer/src/screens/Planted.tsx');
    assert.ok(hits.length > 0, `expected violation for ${label}`);
  }
});

test('fails on planted unlabelled literal money in apps/invitation/src', async () => {
  await loadScan();
  const tree = makeTree({
    ...GOOD_TREE,
    'apps/invitation/src/main.tsx': `
      import React from 'react';
      export function Review() {
        return <p>Suggested allocation: $250,000.00</p>;
      }
    `,
  });
  try {
    const r = tree.run();
    assert.equal(r.status, 1, 'expected non-zero exit for fabricated money in apps/invitation/src');
    assert.match(r.stderr, /apps\/invitation\/src\/main\.tsx/);
  } finally {
    tree.done();
  }
});

test('fails on unlabelled data fixtures, money constants, and unlabelled JSON files', async () => {
  const { scanSource } = await loadScan();

  const objHits = scanSource(
    `export const FALLBACK = [{ asset: 'BTC', balance: '1.2500', value: '$81,250.00' }];`,
    'apps/customer/src/features/money/fallback.ts',
  );
  assert.ok(objHits.length >= 2, `expected object fixture hits, got ${objHits.length}`);

  const constHits = scanSource(`const DEFAULT_PRICE = '68412.50';`, 'apps/customer/src/features/trade/defaults.ts');
  assert.ok(constHits.length >= 1, 'expected hardcoded money constant hit');

  const jsonHits = scanSource(`{"BTC/USDT": {"last": "65044.96"}}`, 'apps/customer/src/data/live-prices.json');
  assert.ok(jsonHits.length >= 1, 'expected unlabelled JSON fixture hit');

  const labelledJson = scanSource(`{"label": "TEST", "BTC/USDT": {"last": "65044.96"}}`, 'apps/customer/src/data/demo-prices.json');
  assert.equal(labelledJson.length, 0, 'JSON fixture labelled TEST should pass');
});

test('scoped local demo exemption has no whole-file loophole and fails if <TestTag /> is removed', async () => {
  const { scanSource } = await loadScan();

  // Removing <TestTag /> from DomPreview must immediately fail SAMPLE_LEVELS.
  const untagged = scanSource(
    `
    const SAMPLE_LEVELS = [{ price: '100.30', size: '1.5' }];
    export function DomPreview() {
      return <section>{SAMPLE_LEVELS.map((r) => <div>{r.price}</div>)}</section>;
    }
    `,
    'apps/customer/src/features/trade/screen/terminal/index.tsx',
  );
  assert.ok(untagged.length > 0, 'removing <TestTag /> must fail local fixture');

  // Adding fabricated money to a live sibling component in a file that ALSO has a <TestTag /> tab must fail.
  const mixedFile = scanSource(
    `
    const SAMPLE_LEVELS = [{ price: '100.30', size: '1.5' }];
    function DomTab() {
      return <section><TestTag />{SAMPLE_LEVELS.map((r) => <div>{r.price}</div>)}</section>;
    }
    export function LiveTab() {
      return <div><span>$68,412.50</span></div>;
    }
    `,
    'apps/customer/src/features/trade/screen/terminal/index.tsx',
  );
  assert.ok(
    mixedFile.some((h) => h.text.includes('$6')),
    'live sibling component must NOT be exempted by another tab rendering <TestTag />',
  );

  // Removing visible TEST labels from a dedicated /kit file must fail.
  const strippedKit = scanSource(
    `export default function VoltKit() { return <section><Amount value="$12,468.50" /></section>; }`,
    'apps/customer/src/app/kit/VoltKit.tsx',
  );
  assert.ok(strippedKit.length > 0, 'dedicated /kit surface without visible TEST/DEMO label must fail');
});

test('fails when production code imports a test fixture, mock, or KitParts outside /kit/', async () => {
  const { scanSource } = await loadScan();

  const fixtureImport = scanSource(
    `import tickers from '../data/__fixtures__/tickers.json'; export const x = tickers;`,
    'apps/customer/src/features/home/Bad.tsx',
  );
  assert.ok(fixtureImport.length > 0, 'importing __fixtures__ must fail');

  const mockImport = scanSource(
    `import { mock } from './trade.mock.mjs'; export const x = mock;`,
    'apps/customer/src/features/trade/screen/buy/Bad.tsx',
  );
  assert.ok(mockImport.length > 0, 'importing *.mock.mjs must fail');

  const kitPartsImport = scanSource(
    `import { HeroCard } from '../../app/kit/KitParts'; export const x = HeroCard;`,
    'apps/customer/src/features/home/Bad.tsx',
  );
  assert.ok(kitPartsImport.length > 0, 'importing KitParts outside /kit/ must fail');
});

test('fails on invented money increments and money-times-money JSX arithmetic', async () => {
  const { scanSource } = await loadScan();

  const incCases = [
    `const t = market?.tickSize ?? '0.01';`,
    `const l = market?.lotSize || 8;`,
    `const TICK_SIZE = '0.01';`,
    `const dp = priceDp === null ? 2 : priceDp;`,
  ];
  for (const code of incCases) {
    const hits = scanSource(code, 'apps/customer/src/features/trade/screen/desk/Bad.ts');
    assert.ok(hits.length > 0, `expected increment violation for: ${code}`);
  }

  const arithHits = scanSource(
    `export const Row = ({ row }: any) => <td>{row.price * row.amount}</td>;`,
    'apps/customer/src/features/trade/screen/desk/BadRow.tsx',
  );
  assert.ok(arithHits.length > 0, 'expected JSX money * money arithmetic violation');
});

test('refuses an empty denominator when either surface is missing or holds only test files', async () => {
  await loadScan();

  const empty = makeTree({});
  try {
    const r = empty.run();
    assert.equal(r.status, 1, 'empty tree must exit 1');
    assert.match(r.stderr, /FABRICATED MONEY SCAN FAILED — .*NOTHING WAS SCANNED\./);
  } finally {
    empty.done();
  }

  const testsOnly = makeTree({
    'apps/customer/src/Only.test.tsx': 'export const x = 1;',
    'apps/invitation/src/main.tsx': 'export const Review = () => null;',
  });
  try {
    const r = testsOnly.run();
    assert.equal(r.status, 1, 'surface with only test files must exit 1');
    assert.match(r.stderr, /FABRICATED MONEY SCAN FAILED — apps\/customer\/src.*NOTHING WAS SCANNED\./);
  } finally {
    testsOnly.done();
  }
});
