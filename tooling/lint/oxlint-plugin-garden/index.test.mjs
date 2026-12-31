import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const OXLINT = join(ROOT, 'node_modules', '.bin', 'oxlint');
const CONFIG = JSON.parse(readFileSync(join(ROOT, '.oxlintrc.json'), 'utf8'));

function lint(files) {
  const dir = mkdtempSync(join(tmpdir(), 'garden-'));
  try {
    const config = { ...CONFIG, jsPlugins: CONFIG.jsPlugins.map((p) => join(ROOT, p)) };
    writeFileSync(join(dir, '.oxlintrc.json'), JSON.stringify(config));
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), text);
    }
    let out = '';
    try {
      out = execFileSync(OXLINT, ['-c', join(dir, '.oxlintrc.json'), '--format', 'unix', ...Object.keys(files)], {
        cwd: dir,
        encoding: 'utf8',
      });
    } catch (e) {
      out = String(e.stdout ?? '');
    }
    return out.split('\n').filter((l) => /:\d+:\d+:/.test(l));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const has = (out, file, rule) => out.some((l) => l.startsWith(`${file}:`) && l.includes(rule));

test('the six garden rules fire on their weeds and name the fix', { skip: !existsSync(OXLINT) && 'no node_modules' }, () => {
  const out = lint({
    'cast.ts': 'export const n = ("1" as unknown as number) + 1;\n',
    'reasonless.ts': `// ${'oxlint'}-disable-next-line no-console\nconsole.log(1);\n`,
    'legacy-eslint.ts': `// ${'eslint'}-disable-next-line no-console -- old syntax\nconsole.log(1);\n`,
    'src/wait.test.ts': 'export async function t() {\n  await new Promise((r) => setTimeout(r, 50));\n}\n',
    'page.pw.mjs': 'export async function t(page) {\n  await page.waitForTimeout(500);\n}\n',
    'any.ts': 'export const f = (x: any) => x;\n',
  });
  assert.ok(has(out, 'cast.ts', 'garden(no-double-cast)'), out.join('\n'));
  assert.ok(
    out.some((l) => l.includes('no-double-cast') && l.includes('type guard')),
    'the cast message names the fix',
  );
  const db = lint({ 'db.ts': "import type { Sql } from 'postgres';\nexport const f = (tx: unknown) => tx as unknown as Sql;\n" });
  assert.ok(
    db.some((l) => l.includes('no-double-cast') && l.includes('Queryable') && l.includes('requireConnection')),
    `a cast to a postgres handle names the shared type: ${db.join('\n')}`,
  );
  assert.ok(has(out, 'reasonless.ts', 'garden(require-suppression-reason)'), out.join('\n'));
  assert.ok(
    has(out, 'legacy-eslint.ts', 'garden(require-suppression-reason)') &&
      out.some((l) => l.startsWith('legacy-eslint.ts:') && l.includes(`${'oxlint'}-disable`)),
    out.join('\n'),
  );
  assert.ok(has(out, 'src/wait.test.ts', 'garden(no-real-clock-wait-in-tests)'), out.join('\n'));
  assert.ok(
    out.some(
      (l) =>
        l.includes('no-real-clock-wait-in-tests') &&
        l.includes('useFakeTimers') &&
        l.includes('TEST age door') &&
        l.includes('signed job door (/internal/jobs/'),
    ),
    'the wait message names the fix: a fake clock in a unit test, the TEST age door or a job pass in a journey',
  );
  assert.ok(has(out, 'page.pw.mjs', 'garden(no-wait-for-timeout)'), out.join('\n'));
  assert.ok(
    out.some(
      (l) =>
        l.includes('no-wait-for-timeout') &&
        l.includes(
          "age the record through its service's TEST age door (packages/service-kit test-age-door.ts; a service with TEST_AGE_DOOR in tooling/scripts/local-stack-services has it",
        ) &&
        l.includes('locator, response or event') &&
        l.includes('signed job door (/internal/jobs/') &&
        l.includes('oxlint-disable-next-line garden/no-wait-for-timeout -- why'),
    ),
    'the waitForTimeout message names the TEST age door, the event, the job pass door for nothing happening, and how to keep a wait no pass replaces',
  );
  assert.ok(has(out, 'any.ts', 'no-explicit-any'), out.join('\n'));
});

import { handSchemaScope } from './copy-rules.js';

const skip = { skip: !existsSync(OXLINT) && 'no node_modules' };

test('no-hand-schema: which customer files it reads', () => {
  const screen = `import { z } from 'zod';\nconst s = z.object({ a: z.string() });\nexport const read = (api) => api.query('x', 'y', undefined, s);\n`;
  const f = 'apps/customer/src/features/x/api.ts';
  assert.equal(handSchemaScope(f, screen), true);
  assert.equal(handSchemaScope('apps/customer/src/features/x/schemas.ts', `export const a = 1;\n`), true);
  assert.equal(
    handSchemaScope('apps/customer/src/features/x/draft.ts', `import { z } from 'zod';\nexport const d = z.object({});\n`),
    false,
  );
  assert.equal(
    handSchemaScope('apps/customer/src/features/x/draft.ts', `// api.query('x', 'y') in a comment only\nexport const a = 1;\n`),
    false,
  );
  assert.equal(handSchemaScope('apps/customer/src/features/x/api.test.ts', screen), false);
  assert.equal(handSchemaScope('apps/customer/src/features/x/api.d.ts', screen), false);
  assert.equal(handSchemaScope('apps/admin/src/api.ts', screen), false);
});

test('no-hand-schema: each hand declaration fails on its own, beside a contracts import or an old exemption comment', skip, () => {
  const api = (name) => `apps/customer/src/features/${name}/api.ts`;
  const reads = `export const read = (api) => api.query('x', 'y', undefined, s);\n`;
  const out = lint({
    [api('one')]: `import { z } from 'zod';\nconst s = z.object({ a: z.string() });\n${reads}`,
    [api('beside')]:
      `import { z } from 'zod';\nimport { rankStateSchema } from '@intafaced/contracts/identity';\n` +
      `export const rank = rankStateSchema.pick({ rank: true });\nconst s = z.object({ a: z.string() });\n${reads}`,
    [api('excused')]:
      `// hand-declared-ok: svc-x has no schema in packages/contracts\nimport { z } from 'zod';\nconst s = z.object({});\n${reads}`,
    [api('many')]:
      `import { z } from 'zod';\nconst s = z.object({ a: z.object({ b: z.string() }) });\n` +
      `const t = z.array(z.object({ c: z.string() }));\nconst u = z.discriminatedUnion('k', [z.object({ k: z.literal('a') })]);\n${reads}`,
    [api('right')]: `import { rankStateSchema } from '@intafaced/contracts/identity';\nconst s = rankStateSchema.extend({});\n${reads}`,
  });
  const lines = (name) => out.filter((l) => l.startsWith(`${api(name)}:`) && l.includes('garden(no-hand-schema)'));
  const one = lines('one');
  assert.equal(one.length, 1, one.join('\n'));
  assert.ok(one[0].startsWith(`${api('one')}:2:`) && one[0].includes('@intafaced/contracts'), one[0]);
  const beside = lines('beside');
  assert.equal(beside.length, 1, `a hand schema beside a contracts import still fails: ${beside.join('\n')}`);
  assert.ok(beside[0].startsWith(`${api('beside')}:4:`), beside[0]);
  const excused = lines('excused');
  assert.equal(excused.length, 1, `the old exemption comment excuses nothing: ${excused.join('\n')}`);
  const many = lines('many');
  assert.deepEqual(
    many.map((l) => l.split(':')[1]),
    ['2', '3', '4'],
    many.join('\n'),
  );
  assert.deepEqual(lines('right'), []);
});

test('no-number-money: the customer app never makes money a float, and chartValue() is the one way onto a chart', skip, () => {
  const C = 'apps/customer/src/';
  const out = lint({
    [`${C}features/trade/screen/desk/Ticket.tsx`]:
      "import { chartValue } from '../../../shared/chart-value';\nexport const intent = (a: string) => ({ kind: 'place_order', amount: String(chartValue(a)) });\n",
    [`${C}shared/send.ts`]: 'export function amountToSend(amount: string): number {\n  return Number(amount);\n}\n',
    [`${C}features/x/body.ts`]: 'export const body = (a: string) => JSON.stringify({ amount: chartValue(a) });\n',
    [`${C}features/x/label.ts`]: 'export const label = (p: string) => `${chartValue(p)} USD`;\n',
    [`${C}features/x/held.ts`]: 'export function f(p: string) {\n  const y = chartValue(p) * 2;\n  return y.toFixed(2);\n}\n',
    [`${C}features/x/names.ts`]:
      'export const a = (o: { price: string }) => parseFloat(o.price);\nexport const b = (amount: string) => +amount;\nexport const c = (t: string) => Number(t.trim()) + Number.parseFloat(feeTotal);\n',
    [`${C}features/x/parts.ts`]:
      'export const a = (o: { priceUsd: string }) => Number(o.priceUsd);\nexport const b = (amount_in: string) => Number(amount_in);\nexport const c = (bar: { c: string }) => Number(bar.c);\nexport const d = (prices: string[]) => prices.map(Number);\n',
    [`${C}features/x/venue.ts`]:
      'export const a = (o: { px: string; markPx: string }) => Number(o.px) + Number(o.markPx);\nexport const b = (prices: string[]) => prices.map((p) => Number(p));\nexport const c = (amount: string) => parseInt(amount, 10);\n',
    [`${C}features/x/callbacks.ts`]: [
      'export const a = (amounts: string[]) => amounts.map((p) => {\n  return Number(p);\n});',
      'export const b = (amounts: string[]) => amounts.map(function (p) {\n  return Number(p);\n});',
      'export const c = (amounts: string[]) => amounts.reduce((s, x) => s + Number(x), 0);',
      'export const d = (amounts: string[]) => Array.from(amounts, Number);',
      'export const e = (amounts: string[]) => amounts.map(Number.parseFloat);',
      'export const f = (amount: string) => Number(String(amount));',
      'export const g = (ids: string[], amounts: string[]) => ids.map((p) => Number(p)).concat(amounts.length);',
      '',
    ].join('\n'),
    [`${C}features/x/alias.ts`]:
      "import { chartValue as cv } from '../../shared/chart-value';\nexport const s = (a: string) => String(cv(a));\n",
    [`${C}features/x/space.ts`]:
      "import * as ns from '../../shared/chart-value';\nexport const s = (a: string) => String(ns.chartValue(a));\n",
    [`${C}features/x/shown.tsx`]:
      'import { chartValue } from \'../../shared/chart-value\';\nexport const P = ({ a }: { a: string }) => <span title="x">{chartValue(a)}</span>;\nexport const L = ({ a }: { a: string }) => <Line price={chartValue(a)} />;\n',
    [`${C}features/x/book.ts`]: [
      'export const a = (bids: [string, string][]) => bids.map(([p, s]) => Number(p) * Number(s));',
      'export function b(amounts: string[]) {\n  let t = 0;\n  for (const p of amounts) t += Number(p);\n  return t;\n}',
      'export const c = (p: string) => Number(p);',
      '',
    ].join('\n'),
    [`${C}features/x/counts.ts`]:
      'export const a = (o: { widthPx: string; lastSeenAt: string; totalPages: string; pageSize: string }) =>\n  Number(o.widthPx) + Number(o.lastSeenAt) + Number(o.totalPages) + Number(o.pageSize);\n',
    [`${C}features/x/rates.ts`]:
      'export const a = (feeBps: string) => Number(feeBps);\nexport const b = (m: { open: boolean }) => Number(m.open);\nexport const c = (ids: string[]) => ids.map(Number);\nexport const d = (ids: string[]) => ids.map((id) => Number(id));\nexport const e = (page: string) => parseInt(page, 10);\n',
    [`${C}data/poll.spec.ts`]: 'export const ms = (s: string) => Number(s);\n',
    [`${C}data/poll.ts`]: 'export const ms = (s: string) => Number(s);\n',
    [`${C}data/deep/fixed.ts`]: 'export const f = (n: number) => n.toFixed(2);\n',
    [`${C}features/trade/screen/desk/Book.tsx`]: 'export const n = (s: string) => +s;\n',
    [`${C}features/trade/screen/options/Chain.tsx`]:
      'export const n = (s: string) => new Number(s);\nexport const chartValue = (v: string) => Number(v);\n',
    [`${C}shared/chart-value.ts`]: 'export function chartValue(value: string): number {\n  return Number(value);\n}\n',
    [`${C}features/trade/screen/chart/depth.ts`]:
      "import { chartValue } from '../../../shared/chart-value';\nexport const d = (h: { y(p: number): number }, price: string) => {\n  const y = h.y(chartValue(price));\n  return `M ${y.toFixed(1)}`;\n};\n",
    [`${C}features/x/plain.ts`]:
      'export const m = (minutes: string) => Number(minutes.trim()) * 60;\nexport const ok = (ms: number) => Number.isFinite(ms);\n',
    [`${C}data/sparkline.ts`]: 'export const y = (s: string) => Number(s);\n',
    [`${C}data/__fixtures__/book.ts`]: 'export const y = (s: string) => Number(s);\n',
    [`${C}features/trade/screen/desk/chart/axis.ts`]: 'export const y = (s: string) => Number(s);\n',
    [`${C}data/prose.ts`]:
      "// never parseFloat(x) or Number(x)\nexport const s = 'Number(x) .toFixed(2)';\nexport const t = (a: number, b: number) => a + b;\n",
    [`${C}data/poll.test.ts`]: 'export const ms = (amount: string) => Number(amount);\n',
    'services/svc-x/src/rate.ts': 'export const r = (amount: string) => Number(amount);\n',
  });
  const fires = (file, n = 1) =>
    assert.equal(
      out.filter((l) => l.startsWith(`${file}:`) && l.includes('garden(no-number-money)')).length,
      n,
      `${file}\n${out.join('\n')}`,
    );
  fires(`${C}features/trade/screen/desk/Ticket.tsx`);
  assert.ok(
    out.some(
      (l) => l.startsWith(`${C}features/trade/screen/desk/Ticket.tsx:`) && l.includes('send or show the decimal string it was made from'),
    ),
    'the chart case names the fix',
  );
  fires(`${C}shared/send.ts`);
  assert.ok(
    out.some((l) => l.startsWith(`${C}shared/send.ts:`) && l.includes('`amount` is money') && l.includes('parseAmount/formatAmount')),
    'the float case names the fix',
  );
  fires(`${C}features/x/body.ts`);
  fires(`${C}features/x/label.ts`);
  fires(`${C}features/x/held.ts`);
  fires(`${C}features/x/names.ts`, 3);
  fires(`${C}features/x/parts.ts`, 4);
  fires(`${C}features/x/venue.ts`, 4);
  fires(`${C}features/x/callbacks.ts`, 6);
  fires(`${C}features/x/alias.ts`);
  fires(`${C}features/x/space.ts`);
  fires(`${C}features/x/shown.tsx`);
  fires(`${C}features/x/book.ts`, 3);
  fires(`${C}features/x/counts.ts`, 0);
  fires(`${C}features/x/rates.ts`, 0);
  fires(`${C}data/poll.spec.ts`);
  fires(`${C}data/poll.ts`);
  fires(`${C}data/deep/fixed.ts`);
  fires(`${C}features/trade/screen/desk/Book.tsx`);
  fires(`${C}features/trade/screen/options/Chain.tsx`, 2);
  for (const quiet of [
    'shared/chart-value.ts',
    'features/trade/screen/chart/depth.ts',
    'features/x/plain.ts',
    'data/sparkline.ts',
    'data/__fixtures__/book.ts',
    'features/trade/screen/desk/chart/axis.ts',
    'data/prose.ts',
    'data/poll.test.ts',
  ])
    fires(`${C}${quiet}`, 0);
  fires('services/svc-x/src/rate.ts', 0);
});

test(
  'no-effect-in-product: an effect in a room, screen, the shell or an admin desk fires; the data layers, shared hooks and tests do not',
  skip,
  () => {
    const effect = "import { useEffect } from 'react';\nexport function R() {\n  useEffect(() => {}, []);\n  return null;\n}\n";
    const out = lint({
      'apps/customer/src/features/money/Room.tsx': effect,
      'apps/customer/src/features/home/screen/index.tsx': effect.replace(/useEffect/g, 'useLayoutEffect'),
      'apps/customer/src/app/Shell.tsx':
        "import React from 'react';\nexport function S() {\n  React.useEffect(() => {}, []);\n  return null;\n}\n",
      'apps/customer/src/shared/resource.ts': effect,
      'apps/customer/src/data/hooks.ts': effect,
      'apps/customer/src/features/money/Room.test.tsx': effect,
      'apps/admin/src/components/desk.tsx': effect,
      'apps/admin/src/lib/hooks/use-resource.ts': effect,
      'apps/admin/src/components/desk.test.tsx': effect,
    });
    for (const f of [
      'apps/customer/src/features/money/Room.tsx',
      'apps/customer/src/features/home/screen/index.tsx',
      'apps/customer/src/app/Shell.tsx',
      'apps/admin/src/components/desk.tsx',
    ])
      assert.ok(has(out, f, 'garden(no-effect-in-product)'), `${f}\n${out.join('\n')}`);
    assert.ok(
      out.some((l) => l.includes('no-effect-in-product') && l.includes('src/shared/resource.ts')),
      'the message names the fix',
    );
    assert.ok(
      out.some((l) => l.startsWith('apps/admin/src/components/desk.tsx:') && l.includes('src/lib/hooks/use-resource.ts')),
      'the admin message names its own hook',
    );
    for (const f of [
      'apps/customer/src/shared/resource.ts',
      'apps/customer/src/data/hooks.ts',
      'apps/customer/src/features/money/Room.test.tsx',
      'apps/admin/src/lib/hooks/use-resource.ts',
      'apps/admin/src/components/desk.test.tsx',
    ])
      assert.ok(!has(out, f, 'garden(no-effect-in-product)'), `${f}\n${out.join('\n')}`);
  },
);
