import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  KEY_EXPR_CAP,
  applyAllow,
  checkMigration,
  checkPolicy,
  checkReader,
  checkReaderPackage,
  checkSchemaTs,
  checkSource,
  findCycles,
  keyExpression,
  namesRealExchange,
  scan,
  vueDeps,
} from './boundary-scan.mjs';

const eq = (a, b, m) => assert.deepEqual(a, b, m);
const schemas = ['trade', 'pay', 'mining_pool'];
const t = (text, ctx) =>
  checkSource(text, { rel: 'services/svc-pay/src/x.ts', group: 'services', service: 'svc-pay', ...ctx }, schemas).map((f) => f.rule);

test('checkSource and checkMigration: the boundary and money rules', () => {
  eq(t("import x from '../../svc-trade/src/a.js';"), ['B-hops'], 'sibling hop');
  eq(t("import x from '../helpers.js';"), [], 'plain import');
  eq(t("// import x from '../../svc-trade/a.js'"), [], 'comment ignored');
  eq(t('await sql`SELECT * FROM trade.orders`'), ['B-sql'], 'other schema');
  eq(t('await sql`SELECT * FROM pay.orders`'), [], 'own schema');
  eq(t("const r = { entries: [{ account: a, direction: 'debit', amount: 1n }] };"), ['M-entries'], 'inline entries');
  eq(t('const a = { entries: [] };'), [], 'audit entries are not postings');
  eq(
    t("const r = { entries: [{ account: a, direction: 'debit' }] };", {
      rel: 'packages/ledger-client/src/r.ts',
      group: 'packages',
      service: null,
    }),
    [],
    'ledger-client owns entries',
  );
  eq(t('export class MyLedger implements LedgerClient {}'), ['M-client'], 'own ledger client');
  eq(t("await fetch(`${base}/trpc/post`, { method: 'POST' });"), ['M-client'], 'direct ledger post');
  eq(t('const c = createHttpLedgerClient({ baseUrl });'), [], 'shared client');
  eq(
    t('class L implements LedgerClient {}', { rel: 'services/svc-ledger/src/s.ts', service: 'svc-ledger' }),
    [],
    'ledger service owns the interface',
  );
  eq(t('post({ idempotencyKey: `x:${randomUUID()}` })'), ['M-key'], 'random key');
  eq(t('post({ idempotencyKey: `x:${order.id}` })'), [], 'business key');
  eq(
    checkMigration('  hold_amount numeric(38,18) NOT NULL,', { rel: 'm.sql' }).map((f) => f.rule),
    ['M-balance'],
    'balance column',
  );
  eq(checkMigration('  filled_at timestamptz,', { rel: 'm.sql' }), [], 'plain column');
});

test('evasions: generic SQL tags, balance columns, keys, pushed entries and ledger clients', () => {
  eq(t('await sql<{ a: string }[]>`SELECT * FROM trade.orders`'), ['B-sql'], 'evasion 1: generic sql tag');
  eq(t('await tx`SELECT * FROM trade.orders`'), ['B-sql'], 'evasion 1: tx tag');
  eq(t('await tx<Row[]>`SELECT * FROM "trade"."orders"`'), ['B-sql'], 'evasion 1: tx generic quoted');
  eq(t('await sql.unsafe("SELECT * FROM trade.orders")'), ['B-sql'], 'evasion 1: unsafe string');
  eq(t('const msg = "amounts come from ledger.balance(houseFees)"'), [], 'a function call is not a table');
  eq(
    checkMigration('  ADD COLUMN IF NOT EXISTS "available" numeric(38, 18) NOT NULL DEFAULT 0;', { rel: 'm.sql' }).map((x) => x.rule),
    ['M-balance'],
    'evasion 2: ADD COLUMN available',
  );
  eq(checkMigration('ALTER TABLE x ADD COLUMN margin_current numeric;', { rel: 'm.sql' }).length, 1, 'ADD COLUMN margin mirror');
  eq(checkMigration('  "refunded_count" integer NOT NULL DEFAULT 0,', { rel: 'm.sql' }), [], 'a count is not a balance');
  eq(
    checkSchemaTs("export const t = pgTable('t', { held: numeric('held', { precision: 38 }) });", { rel: 's.ts' }).length,
    1,
    'drizzle schema column',
  );
  eq(t('const k = randomUUID();\nawait post({ idempotencyKey: k });'), ['M-key'], 'evasion 3: key from a variable');
  eq(t('const k = `x:${Date.now()}`;\nawait post({ idempotencyKey: `pay:${k}` });'), ['M-key'], 'evasion 3: key from a clock variable');
  eq(t('await post({\n  idempotencyKey:\n    `x:${randomUUID()}`,\n});'), ['M-key'], 'evasion 3: key on the next line');
  eq(t('const id = randomUUID();\nfoo(id);\nawait post({ idempotencyKey: `x:${row.id}` });'), [], 'property named like a random local');
  eq(t('const idempotencyKey = randomUUID();\nawait post({ idempotencyKey });'), ['M-key'], 'evasion 3: shorthand key');
  eq(
    t("const e = [];\ne.push({ account: a, direction: 'debit', amount: 1n });\nawait post({ entries: e });"),
    ['M-entries'],
    'evasion 4: entries pushed',
  );
  eq(t("type Row = { direction: 'debit' | 'credit' };"), [], 'a direction type union is not an entry');
  eq(t('const c: LedgerClient = { post, balance };'), ['M-client'], 'evasion 5: object-literal client');
  eq(t('const c = makeThing() as LedgerClient;'), ['M-client'], 'cast client');
  eq(t('export function build(): LedgerClient { return { post, balance }; }'), ['M-client'], 'factory without the shared client');
  eq(t('export function build(): LedgerClient { return createHttpLedgerClient({}); }'), [], 'factory over the shared client');
  eq(t('const p = "/trpc/post"; await fetch(base + p);'), ['M-client'], 'ledger path in a variable');
});

test('checkSource: reading another service from disk', () => {
  eq(
    t("const root = join(ROOT, 'services', 'svc-x', 'src', 'a.ts'); readFileSync(root);"),
    [],
    'a variable path is not seen (known limit, documented in the header)',
  );
  eq(
    t("readFileSync(join(ROOT, 'services', 'svc-x', 'src', 'a.ts'), 'utf8')", {
      rel: 'packages/p/src/a.ts',
      group: 'packages',
      service: null,
    }),
    ['B-reads'],
    'package reads a service from disk',
  );
  eq(t("readFileSync(join(__dirname, '..', 'svc-trade', 'a.ts'))"), ['B-reads'], 'service reads a sibling service from disk');
  eq(t("readFileSync(join(__dirname, 'svc-pay.txt'))"), [], 'own name is fine');
});

test('findCycles', () => {
  eq(
    findCycles(
      new Map([
        ['a', ['b']],
        ['b', ['c']],
        ['c', ['a']],
      ]),
    ).length,
    1,
    'cycle found',
  );
  eq(
    findCycles(
      new Map([
        ['a', ['b']],
        ['b', []],
      ]),
    ).length,
    0,
    'no cycle',
  );
  eq(
    findCycles(
      new Map([
        ['a', ['b', 'c']],
        ['b', ['c']],
        ['c', []],
      ]),
    ).length,
    0,
    'diamond is not a cycle',
  );
});

test('checkSource and checkMigration: INSERT, TRUNCATE, entries with a variable direction, balance column spellings', () => {
  eq(t('await sql`INSERT INTO trade.orders(id, amount) VALUES (1, 2)`'), ['B-sql'], 'INSERT INTO with no space before the column list');
  eq(t('await sql`TRUNCATE trade.orders`'), ['B-sql'], 'TRUNCATE other schema');
  eq(t('post({ entries:[{ account: a, direction: row.dir, amount }] });'), ['M-entries'], 'entries with a variable direction');
  eq(
    t("const DEBIT = 'debit';\npost({ entries: [{ account: a, direction: DEBIT }] });"),
    ['M-entries'],
    'entries with a constant direction',
  );
  eq(checkMigration('  balances numeric(38,18),', { rel: 'm.sql' }).length, 1, 'plural balance column');
  eq(checkMigration('  availablebalance numeric,', { rel: 'm.sql' }).length, 1, 'run-together balance column');
  eq(checkMigration('  available int8 NOT NULL,', { rel: 'm.sql' }).length, 1, 'int8 available column');
});

test('keyExpression: an unterminated key reads at most its cap', () => {
  for (const [open, name] of [
    ['', 'bare'],
    ["'", 'single-quoted'],
    ['"', 'double-quoted'],
    ['`', 'template'],
  ]) {
    const flood = `idempotencyKey: ${open}${'idempotencyKey: '.repeat(20000)}`;
    const read = keyExpression(flood, 'idempotencyKey'.length).length;
    assert.ok(read <= KEY_EXPR_CAP + 1, `an unterminated ${name} key expression read ${read} characters`);
  }
  eq(t('idempotencyKey: '.repeat(20000)), [], 'a flood of unterminated keys scans and finds nothing');
});

test('vueDeps', () => {
  const vue = (json) => vueDeps('apps/x/package.json', json).map((x) => x.detail);
  eq(vue({ dependencies: { vue: '3.5.0' } }), ['dependencies vue'], 'a vue dependency');
  eq(
    vue({ devDependencies: { '@vue/compiler-sfc': '3', 'vue-router': '4', nuxt: '3' }, peerDependencies: { vuex: '4' } }),
    ['devDependencies @vue/compiler-sfc', 'devDependencies vue-router', 'devDependencies nuxt', 'peerDependencies vuex'],
    'the Vue family in every dependency kind',
  );
  eq(
    vue({ dependencies: { react: '19', 'react-dom': '19', vitest: '4', vite: '7', 'eslint-plugin-vuejs-accessibility': '1' } }),
    [],
    'React, Vite and lookalikes pass',
  );
});

test('applyAllow', () => {
  const f = { rule: 'B-deps', file: 'a/package.json', detail: 'devDependencies @intafaced/svc-x' };
  eq(applyAllow([f], [{ rule: 'B-deps', file: 'a/package.json', reason: 'r' }]).open, [], 'allowed');
  eq(applyAllow([], [{ rule: 'B-deps', file: 'a/package.json', reason: 'r' }]).stale.length, 1, 'stale allow entry');
});

const DOOR = 'packages/market-reader/src/door.ts';
const doorText = [
  "import { MarketReaderError } from './types.js';",
  "const HOST = 'api.hyperliquid.xyz';",
  'const INFO_URL = `https://${HOST}/info`;',
  'const STREAM_URL = `wss://${HOST}/ws`;',
  'const ANSWER_MS = 10_000;',
  'export const ask = (init) => globalThis.fetch(INFO_URL, init);',
  'export const open = () => new globalThis.WebSocket(STREAM_URL);',
].join('\n');

test('the real exchange: its address, whole or in pieces', () => {
  for (const planted of [
    "const url = 'https://api.hyperliquid.xyz/info';",
    'const url = "wss://api-ui.hyperliquid.xyz/ws";',
    'fetch(`${scheme}//app.hyperliquid.xyz/api`);',
    "const host = 'api.' + 'hyperliquid.xyz';",
    "const host = 'api.hyper' + 'liquid' + '.xyz';",
    "const host = ['api', 'hyperliquid', 'xyz'].join('.');",
    "const host = `api.${'hyperliquid'}.xyz`;",
    'const host = `api.${name}.xyz`;',
    'const host = `api.hyperliquid.${tld}`;',
    "const host = 'api.hyperliquid' + tld;",
    "const host = 'api.hyperliquid\\x2exyz';",
    "const host = 'api.hyperliquid%2Exyz';",
    "const url = HL_TESTNET_API_URL.replace('-testnet', '');",
    "import { HttpTransport } from '@nktkas/hyperliquid';",
    'TRADE_USER_VENUE_URL: https://api.hyperliquid.xyz',
  ])
    eq(namesRealExchange(planted).length > 0, true, planted);
  for (const good of [
    "const url = 'https://api.hyperliquid-testnet.xyz/exchange';",
    '// the terms at https://app.hyperliquid.xyz/terms',
    '/** External: https://app.hyperliquid.xyz/terms */',
    "import { x } from '@intafaced/venue-hyperliquid';",
    "import { signUserSignedAction } from '@nktkas/hyperliquid/signing';",
    "const by = 'trade.xyz'; const coins = ['BTC', 'xyz:TSLA'];",
  ])
    eq(namesRealExchange(good), [], good);
});

test('the reader of public prices can only read', () => {
  eq(checkReader(doorText, DOOR), [], 'its door');
  const door = (from, to) =>
    checkReader(
      doorText.replace(from, () => to),
      DOOR,
    );
  for (const [from, to] of [
    ['${HOST}/info', '${HOST}/exchange'],
    ['${HOST}/info', "${HOST}/ex' + 'change"],
    ['${HOST}/info', '${HOST}/explorer'],
    ["const HOST = 'api.hyperliquid.xyz'", "const HOST = 'api.hyperliquid.xyz.example.com'"],
    ["const HOST = 'api.hyperliquid.xyz'", 'const HOST = process.env.HOST'],
    ['const ANSWER_MS', "const OTHER = 'https://example.com';\nconst ANSWER_MS"],
  ])
    eq(door(from, to).length > 0, true, to);
  const inside = (code) => checkReader(code, 'packages/market-reader/src/reader.ts');
  for (const planted of [
    "import { privateKeyToAccount } from 'viem/accounts';",
    "import 'ethers';",
    "import{createSign}from'node:crypto';",
    "import { HyperliquidTestnetUserVenue } from '@intafaced/venue-hyperliquid';",
    "export * from '../../venue-hyperliquid/src/signing.js';",
    "const m = await import('viem');",
    'const m = await import(name);',
    'await wallet.signTypedData(order);',
    "send({ type: 'x', signature });",
    "send({ type: 'approveAgent' });",
    "ask({ type: 'clearinghouseState', user });",
    "await fetch('/info');",
    'const ws = new WebSocket(url);',
  ])
    eq(inside(planted).length > 0, true, planted);
  eq(
    inside("import { arr } from '@intafaced/venue-hyperliquid/public-wire';\nimport { x } from './door.js';\nconst s = signal;"),
    [],
    'what it may load',
  );
  const json = { exports: { '.': {} }, dependencies: { '@intafaced/venue-hyperliquid': 'workspace:*' }, devDependencies: { vitest: '4' } };
  eq(checkReaderPackage(json), [], 'its package.json');
  eq(checkReaderPackage({ ...json, dependencies: { ...json.dependencies, viem: '2' } }).length, 1, 'one more dependency');
  eq(checkReaderPackage({ ...json, exports: { ...json.exports, './door': './dist/door.js' } }).length, 1, 'a second entry');
});

const LOOK = 'apps/customer/src/features/trade/look/reader/';
const lookDoor = [
  "const HOST = 'api.hyperliquid.xyz';",
  'export const INFO_URL = `https://${HOST}/info`;',
  "export const questionBody = ({ user }) => JSON.stringify({ type: 'clearinghouseState', user });",
  "export const ask = (body) => fetch(INFO_URL, { method: 'POST', body });",
].join('\n');

test('the reader of a pasted address can only ask, and only its door does', () => {
  eq(checkReader(lookDoor, `${LOOK}door.ts`), [], 'its door');
  for (const [from, to] of [
    ['${HOST}/info', '${HOST}/exchange'],
    ['${HOST}/info', "${HOST}/ex' + 'change"],
    ['https://${HOST}/info', 'wss://${HOST}/ws'],
    ["'api.hyperliquid.xyz'", "'api.hyperliquid.xyz.example.com'"],
    ['fetch(INFO_URL', "fetch('https://example.com'"],
    ['fetch(INFO_URL', 'new WebSocket(INFO_URL'],
    ['fetch(INFO_URL', 'navigator.sendBeacon(INFO_URL'],
    ["'clearinghouseState'", "'approveAgent'"],
    ['user })', 'user, nonce, signature })'],
    ['export const ask', "import { signTypedData } from 'viem/accounts';\nexport const ask"],
    ['export const ask', "import { api } from '../../../../shared/api';\nexport const ask"],
  ]) {
    const planted = lookDoor.replace(from, () => to);
    eq(planted === lookDoor, false, `planted ${to}`);
    eq(checkReader(planted, `${LOOK}door.ts`).length > 0, true, to);
  }
  const inside = (code) => checkReader(code, `${LOOK}account.ts`);
  eq(inside("import { ask } from './door';\nask({ type: 'clearinghouseState', user });"), [], 'names whose account it reads');
  for (const planted of [
    "import { useApi } from '../../../session';",
    "import { keccak256 } from 'viem';",
    "await fetch('/info');",
    "ask({ type: 'order', action });",
  ])
    eq(inside(planted).length > 0, true, planted);
  eq(
    checkReader("ask({ type: 'clearinghouseState', user });", 'packages/market-reader/src/reader.ts').length,
    1,
    'prices still name nobody',
  );
});

test("the app's policy lets the browser reach /info of the real exchange and nothing else of it", () => {
  const policy = (sources) =>
    `add_header Content-Security-Policy "connect-src \${ORIGINS} https://api.turnkey.com${sources}; media-src 'self'" always;`;
  const info = ' https://api.hyperliquid.xyz/info';
  eq(checkPolicy(policy(info)), [], 'the one path');
  for (const planted of [
    ' https://api.hyperliquid.xyz',
    ' https://api.hyperliquid.xyz/',
    ' https://api.hyperliquid.xyz/exchange',
    ' https://api.hyperliquid.xyz/info/',
    ' https://*.hyperliquid.xyz/info',
    ' wss://api.hyperliquid.xyz/ws',
  ]) {
    eq(checkPolicy(policy(planted)).length > 0, true, planted);
    eq(checkPolicy(policy(info + planted)).length > 0, true, `beside /info:${planted}`);
  }
});

test('the real exchange: the scan finds a planted address wherever it stands', () => {
  const root = mkdtempSync(join(tmpdir(), 'boundary-'));
  const plant = {
    [DOOR]: doorText,
    'packages/market-reader/src/reader.ts': "import 'viem';",
    [`${LOOK}door.ts`]: lookDoor,
    [`${LOOK}account.ts`]: "import 'viem';",
    'apps/customer/src/features/trade/look/looked.ts': "import { ask } from './reader/door';",
    'apps/customer/src/features/trade/look/good.ts': "import { readAccount } from './reader/account';",
    'apps/customer/security-headers.conf.template': 'connect-src https://api.hyperliquid.xyz;',
    'apps/customer/nginx.conf': 'proxy_pass https://api.hyperliquid.xyz;',
    'packages/venue-practice/src/index.ts': "export const URL = 'https://api.' + 'hyperliquid.xyz';",
    'packages/venue-practice/src/inside.ts': "import { askInfo } from '../../market-reader/src/door.js';",
    'packages/venue-practice/src/good.ts': "import { MarketReader } from '@intafaced/market-reader';",
    'packages/venue-practice/src/a.test.ts': "const url = 'https://api.hyperliquid.xyz';",
    'apps/customer/tests/a.pw.mjs': "const url = 'https://api.hyperliquid.xyz';",
    'tooling/scripts/a.mjs': "const url = 'https://api.hyperliquid.xyz';",
    'crates/a/src/lib.rs': 'const URL: &str = concat!("hyperliquid", ".xyz");',
    '.github/workflows/a.yml': 'env:\n  URL: https://api.hyperliquid.xyz',
    'docker-compose.yml': 'URL: https://api.hyperliquid.xyz',
  };
  try {
    for (const [rel, text] of Object.entries(plant)) {
      mkdirSync(dirname(join(root, rel)), { recursive: true });
      writeFileSync(join(root, rel), text);
    }
    eq(
      scan(root)
        .findings.map(({ rule, file }) => `${rule} ${file}`)
        .sort(),
      [
        'R-host .github/workflows/a.yml',
        'R-host apps/customer/nginx.conf',
        'R-host apps/customer/security-headers.conf.template',
        'R-host apps/customer/tests/a.pw.mjs',
        'R-host crates/a/src/lib.rs',
        'R-host docker-compose.yml',
        'R-host packages/venue-practice/src/a.test.ts',
        'R-host packages/venue-practice/src/index.ts',
        'R-host tooling/scripts/a.mjs',
        'R-look apps/customer/src/features/trade/look/looked.ts',
        'R-look apps/customer/src/features/trade/look/reader/account.ts',
        'R-reader packages/market-reader/src/reader.ts',
        'R-reader packages/venue-practice/src/inside.ts',
      ],
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
