import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { countOf } from '../count-rule.mjs';
import { MOVES_MONEY, NAMES_AN_AMOUNT_ONLY } from './money-calls.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const OXLINT = join(ROOT, 'node_modules', '.bin', 'oxlint');
const skip = !existsSync(OXLINT) && 'no node_modules';
const SEND = 'garden/no-send-outside-spine';
const ADAPTER = 'garden/no-adapter-import';
const SRC = 'apps/customer/src/';

function lint(files, env = {}) {
  const config = JSON.parse(readFileSync(join(ROOT, '.oxlintrc.json'), 'utf8'));
  const dir = mkdtempSync(join(tmpdir(), 'garden-send-'));
  try {
    writeFileSync(join(dir, '.oxlintrc.json'), JSON.stringify({ ...config, jsPlugins: config.jsPlugins.map((p) => join(ROOT, p)) }));
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), text);
    }
    let out = '';
    try {
      out = execFileSync(OXLINT, ['-c', '.oxlintrc.json', '--format', 'json', ...Object.keys(files)], {
        cwd: dir,
        encoding: 'utf8',
        env: { ...process.env, ...env },
      });
    } catch (e) {
      out = String(e.stdout ?? '');
    }
    return JSON.parse(out).diagnostics ?? [];
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const planted = (rule, files, env) => countOf(lint(files, env), rule).files;

// Catches: a room that gets money out past the one review, by any of the doors that exist today.
test('every way to send past the review is a finding, one for each send', skip, () => {
  const one = {
    'hook.tsx': 'const actions = useVenueActions(owner); actions.run(order);',
    'door.ts': 'const p = await venue.prepare(body); await venue.submit(p.actionKey, signature);',
    'protect.ts': 'await venue.createProtection(body); await venue.moveTrigger(id, next); await api.setRiskStop(id, price);',
    'spot.ts': 'await tradeApi.place(draft, seen); await api.cancelAll(symbol); await trade.cancel(order);',
    'resend.ts': 'await actions.resend(key); await resendOrder(client, draft); await writer.check(id, { resend: true });',
    'rest.ts':
      "api.rest('/futures/orders', schema, { method: 'POST', body }); client.rest(`/orders/${id}`, schema, { method: 'DELETE' }); api.rest(`${base}/orders`, schema, { method: 'POST' });",
    'intent.ts':
      "const a = { kind: 'place_order', symbol }; const b = { kind: 'vault_transfer' as const, vault }; const c = { kind: 'withdraw', withdrawalKey };",
    'record.ts': [
      "import { BANK_GLOBAL_SEND, PAY_PAYMENT_REFUND as REFUND, type ProcedureOutput } from '@intafaced/contracts';",
      "import * as P from '@intafaced/contracts';",
      'await api.call(BANK_GLOBAL_SEND, input);',
      'await api.call(REFUND, input);',
      'const flow = { record: P.BANK_EARN_DEPOSIT };',
      'await api.call(RECURRING_CREATE, input);',
    ].join('\n'),
  };
  const found = planted(SEND, Object.fromEntries(Object.entries(one).map(([name, text]) => [`${SRC}features/money/${name}`, text])));
  assert.deepEqual(Object.fromEntries(Object.entries(found).map(([name, n]) => [name.slice(`${SRC}features/money/`.length), n])), {
    'hook.tsx': 1,
    'door.ts': 2,
    'protect.ts': 3,
    'spot.ts': 3,
    'resend.ts': 3,
    'rest.ts': 3,
    'intent.ts': 3,
    'record.ts': 4,
  });
});

// Catches: a rule that refuses reads, previews, key builders and look-alike names, so builders learn to work around it.
test('a read, a preview, a key, a type or a look-alike name is no finding, and neither is an adapter or a test', skip, () => {
  const sends = 'await venue.submit(key, signature);';
  assert.deepEqual(
    planted(SEND, {
      [`${SRC}features/trade/reads.ts`]: [
        "api.rest('/orders', schema, { query: { symbol } });",
        "api.rest('/orders/preview', schema, { method: 'POST', body });",
        "api.rest('/support/tickets', schema, { method: 'POST', body });",
        'const key = keys.cancelBatch(ids);',
        'const last = [...rows].reverse(); dialog.close(); form.submit(); store.resend(message); setLeverage(next);',
        "const row = { kind: 'withdraw', at }; if (intent.kind === 'place_order') show(row);",
        "import type { BANK_LOANS_OPEN } from '@intafaced/contracts';",
        'type Open = ProcedureInput<typeof BANK_LOANS_OPEN>; type Asked = z.input<typeof BANK_LOANS_OPEN.input>;',
        'const answer = BANK_LOANS_OPEN.output.parse(reply);',
        'await api.call(BANK_GLOBAL_QUOTE, input);',
      ].join('\n'),
      [`${SRC}actions/adapters/venue-order.ts`]: sends,
      [`${SRC}features/trade/door.test.ts`]: sends,
      'apps/admin/src/lib/door.ts': sends,
    }),
    {},
  );
});

// Catches: an old send that blocks every change to its file, or a new one that hides behind the list of old ones when a change is judged.
test('the old sends of a file pass, one more does not, and a change is judged on all of them', skip, () => {
  const old = JSON.parse(readFileSync(new URL('./legacy-send-outside-spine-allowlist.json', import.meta.url), 'utf8'));
  const [file, sends] = Object.entries(old)[0];
  const text = (n) => 'await venue.submit(key, signature);\n'.repeat(n);
  assert.deepEqual(planted(SEND, { [file]: text(sends) }), {});
  assert.deepEqual(planted(SEND, { [file]: text(sends + 1) }), { [file]: 1 });
  assert.deepEqual(planted(SEND, { [file]: text(sends) }, { GARDEN_TREE: ROOT }), { [file]: sends });
});

// Catches: a room that imports an adapter directly, which would send without what the review confirmed.
test('only actions/send.ts may import an adapter', skip, () => {
  assert.deepEqual(
    planted(ADAPTER, {
      [`${SRC}actions/send.ts`]: "import { useVenueOrder } from './adapters/venue-order';",
      [`${SRC}actions/adapters/spot.ts`]: "import { signed } from './venue-order';",
      [`${SRC}actions/review/host.tsx`]: "import { useVenueOrder } from '../adapters/venue-order';",
      [`${SRC}features/trade/Room.tsx`]: "import { useVenueOrder } from '@/actions/adapters/venue-order';",
      [`${SRC}features/money/late.ts`]: "const late = import('../../actions/adapters/venue-order');",
      [`${SRC}actions/adapters.test.ts`]: "import { useVenueOrder } from './adapters/venue-order';",
    }),
    { [`${SRC}actions/review/host.tsx`]: 1, [`${SRC}features/trade/Room.tsx`]: 1, [`${SRC}features/money/late.ts`]: 1 },
  );
});

const published = new Map(
  ['bank', 'pay', 'protocol', 'trade'].flatMap((service) =>
    Object.entries(JSON.parse(readFileSync(join(ROOT, `packages/contracts/procedures/svc-${service}.schema.json`), 'utf8')).procedures),
  ),
);
const isCustomerWrite = ({ kind, access }) =>
  kind === 'mutation' && !['service', 'founder'].includes(access.caller) && !/^(?:admin|support):/u.test(access.scope ?? '');
function namesAnAmount(schema) {
  if (Array.isArray(schema)) return schema.some(namesAnAmount);
  if (typeof schema !== 'object' || schema === null) return false;
  return (
    Object.keys(schema.properties ?? {}).some((name) => /amount|qty|quantity|principal|notional/iu.test(name)) ||
    Object.values(schema).some(namesAnAmount)
  );
}

// Catches: a new bank, pay or trade call that takes an amount and that nobody sorted, so its callers would pass unseen.
test('every customer write that takes an amount is sorted: it moves money, or it only names an amount', () => {
  const sorted = new Set([...MOVES_MONEY, ...NAMES_AN_AMOUNT_ONLY]);
  const unsorted = [...published].filter(([name, call]) => isCustomerWrite(call) && namesAnAmount(call.input) && !sorted.has(name));
  assert.deepEqual(
    unsorted.map(([name]) => name),
    [],
    'add each to MOVES_MONEY or to NAMES_AN_AMOUNT_ONLY in tooling/lint/oxlint-plugin-garden/money-calls.js',
  );
});

// Catches: a call renamed or deleted in the contracts while the list keeps its old name and the rule goes blind.
test('every sorted call is still a published write, and stands in one list only', () => {
  assert.deepEqual(
    [...MOVES_MONEY, ...NAMES_AN_AMOUNT_ONLY].filter((name) => published.get(name)?.kind !== 'mutation'),
    [],
  );
  assert.deepEqual(
    MOVES_MONEY.filter((name) => NAMES_AN_AMOUNT_ONLY.includes(name)),
    [],
  );
});
