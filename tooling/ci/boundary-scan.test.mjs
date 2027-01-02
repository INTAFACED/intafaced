import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  KEY_EXPR_CAP,
  applyAllow,
  checkMigration,
  checkReader,
  checkReaderPackage,
  checkAsker,
  checkLoadsReal,
  checkRealNetwork,
  checkReaderUse,
  checkRecorder,
  checkSchemaTs,
  checkSource,
  findCycles,
  keyExpression,
  namesRealExchange,
  scan,
  vueDeps,
  checkLoadsDollars,
  checkRealDollars,
  REAL_DOLLARS,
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

const RECORDER_CLIENT = 'services/svc-trader-record/src/venue/client.ts';
test("the trader's record can only read: one file connects, one holds the key that seals a file, and nothing signs an order", () => {
  const client = readFileSync(join(import.meta.dirname, '../..', RECORDER_CLIENT), 'utf8');
  const elsewhere = 'services/svc-trader-record/src/domain/a.ts';
  eq(checkRecorder(client, RECORDER_CLIENT), [], 'the file that connects, as it is');
  for (const planted of [
    "const { send } = await import(`${'viem'}`);",
    "import { privateKeyToAccount } from 'viem/accounts';",
    "import { secp256k1 } from '@noble/curves/secp256k1';",
    "import { VenueUser } from '@intafaced/venue-hyperliquid';",
    "import { request } from 'node:https';",
    'await this.ask(`${this.places.venueUrl}/exchange`, { request });',
    "const body = { method: 'eth_sendRawTransaction' };",
  ])
    eq(checkRecorder(`${client}\n${planted}`, RECORDER_CLIENT).length > 0, true, planted);
  for (const planted of ['await fetch(url);', 'const f = globalThis["fet" + "ch"];', 'new WebSocket(url);', 'createPrivateKey(pem);'])
    eq(checkRecorder(planted, elsewhere).length, 1, planted);
  eq(checkRecorder("import { EXCHANGE } from '../exchange.js';\nBuffer.from('viem', 'utf8');", elsewhere), [], 'an ordinary file');
});

const ACCOUNT_DOOR = 'packages/account-reader/src/door.ts';
const accountDoorText = [
  "import { obj } from '@intafaced/venue-hyperliquid/wire-json';",
  "const HOST = 'api.hyperliquid.xyz';",
  'const LINE_URL = `wss://${HOST}/ws`;',
  "export const ask = (id, user) => JSON.stringify({ method: 'post', id, request: { type: 'info', payload: { type: 'userRole', user } } });",
  'export const open = () => new globalThis.WebSocket(LINE_URL);',
].join('\n');

test('the reader of public accounts can only read, and only the page without an account may load it', () => {
  eq(checkReader(accountDoorText, ACCOUNT_DOOR), [], 'its door');
  for (const [from, to] of [
    ["type: 'info'", "type: 'action'"],
    ['${HOST}/ws', '${HOST}/exchange'],
    ['`wss://${HOST}/ws`', '`https://${HOST}/info`'],
    ['`wss://${HOST}/ws`', "'wss://example.com/ws'"],
    ['method:', 'signature, method:'],
    ["import { obj } from '@intafaced/venue-hyperliquid/wire-json'", "import { obj } from '@intafaced/venue-hyperliquid/public-wire'"],
  ])
    eq(
      checkReader(
        accountDoorText.replace(from, () => to),
        ACCOUNT_DOOR,
      ).length > 0,
      true,
      to,
    );
  eq(checkReader('const ws = new WebSocket(url);', 'packages/account-reader/src/line.ts').length, 1, 'a second connection');
  const load = "import { AccountReader } from '@intafaced/account-reader';";
  eq(checkReaderUse(load, 'apps/customer/src/next/public/main.tsx'), [], 'the page without an account');
  for (const rel of [
    'apps/customer/src/next/boot.tsx',
    'apps/customer/src/next/publicity/a.ts',
    'services/svc-trade/src/a.ts',
    'packages/venue-practice/src/a.ts',
  ])
    eq(checkReaderUse(load, rel).length, 1, rel);
  eq(
    checkReaderUse("const { AccountReader } = await import('@intafaced/account-reader');", 'apps/customer/src/app/a.ts').length,
    1,
    'loaded later',
  );
  eq(
    checkReaderUse("import '../../../../packages/account-reader/src/line.js';", 'apps/customer/src/next/public/a.ts').length,
    1,
    'from inside',
  );
  const elsewhere = 'apps/customer/src/next/night/a.ts';
  eq(checkReaderUse("import type { PublicBook,\n  PublicFill } from '@intafaced/account-reader';", elsewhere), [], 'only its types');
  for (const code of [
    "import type from '@intafaced/account-reader';",
    "import { type PublicBook, AccountReader } from '@intafaced/account-reader';",
    "import type { PublicBook } from '@intafaced/account-reader';\nimport { AccountReader } from '@intafaced/account-reader';",
    "import type { Line } from '../../../../../packages/account-reader/src/line.js';",
  ])
    eq(checkReaderUse(code, elsewhere).length, 1, code);
  eq(
    checkReaderUse("import { MarketReader } from '@intafaced/market-reader';", 'services/svc-trade/src/a.ts'),
    [],
    'prices may be read by all',
  );
});

test('the reader of an account somebody pastes can only read, and only the play-money exchange may load it', () => {
  const rel = 'packages/address-reader/src/door.ts';
  const door = accountDoorText.replace('const LINE_URL', 'const INFO_URL = `https://${HOST}/info`;\nconst LINE_URL');
  eq(checkReader(door, rel), [], 'its door');
  for (const [from, to] of [
    ['${HOST}/info', '${HOST}/exchange'],
    ['`https://${HOST}/info`', "'https://example.com/info'"],
    ["type: 'info'", "type: 'action'"],
    ['method:', 'signature, method:'],
  ])
    eq(
      checkReader(
        door.replace(from, () => to),
        rel,
      ).length > 0,
      true,
      to,
    );
  eq(checkReader("await fetch('/info');", 'packages/address-reader/src/reader.ts').length, 1, 'a second connection');
  const load = "import { AddressReader } from '@intafaced/address-reader';";
  eq(checkReaderUse(load, 'packages/venue-practice/src/copies.ts'), [], 'the play-money exchange');
  for (const other of [
    'packages/venue-hyperliquid/src/a.ts',
    'packages/venue-sim/src/a.ts',
    'services/svc-trade/src/a.ts',
    'apps/customer/src/next/public/main.tsx',
    'apps/customer/src/next/boot.tsx',
    'tooling/scripts/a.mjs',
  ])
    eq(checkReaderUse(load, other).length, 1, other);
  eq(
    checkReaderUse("import { ask } from '../../address-reader/src/door.js';", 'packages/venue-practice/src/a.ts').length,
    1,
    'from inside, the exchange too',
  );
  eq(
    checkReaderUse("import { AccountReader } from '@intafaced/account-reader';", 'packages/venue-practice/src/a.ts').length,
    1,
    'the other one',
  );
});

test('nobody else loads a file of the page without an account, or the reader comes along behind it', () => {
  const inNext = 'apps/customer/src/next/boot.tsx';
  for (const [rel, code] of [
    // the review's own case: an app module takes the page's wrapper around the reader
    ['apps/customer/src/app/a.ts', "import { Exchange } from '../next/public/exchange';"],
    ['apps/customer/src/next/ui/night/a.tsx', "import { readPasted } from '../../public/address';"],
    [inNext, "export * from './public/exchange';"],
    [inNext, "import type { Exchange } from './public/exchange';"],
    [inNext, "const load = () => import('./public/page');"],
    [inNext, 'const load = () => import(/* later */ `./public/${name}`);'],
    [inNext, "const load = () => import('./' + 'public/page');"],
    [inNext, "const load = () => import('./\\x70ublic/page');"],
    [inNext, "import '../next/./public';"],
    [inNext, "const all = import.meta.glob('./public/*.ts');"],
    [inNext, "it's(); import '@/next/public/page';"],
    [inNext, "const page = await import('../next/pub' + 'lic/exchange');"],
    [inNext, "import { AccountReader } from /* */ '@intafaced/account-reader';"],
    [inNext, "import { AccountReader } from '../../../../packages/account-reader';"],
    [inNext, "const reader = await import('@intafaced/' + 'account-reader');"],
    [inNext, "const reader = await import('@intafaced/account\\x2dreader');"],
    ['apps/invitation/src/main.tsx', "import '../../customer/src/next/public/main';"],
    ['apps/customer/vite.config.ts', "const input = { index: 'index.html', walk: 'src/next/public/main.tsx' };"],
    ['apps/customer/package.json', '{ "imports": { "#walk/*": "./src/next/public/*" } }'],
    ['apps/customer/index.html', '<script type="module" src="/src/next/public/main.tsx"></script>'],
    ['apps/customer/index.html', '<script type=module src=/src/next/public/main.tsx></script>'],
  ])
    eq(checkReaderUse(code, rel).length, 1, `${rel}: ${code}`);
  for (const [rel, code] of [
    ['apps/customer/walk-away.html', '<script type="module" src="/src/next/public/main.tsx"></script>'],
    ['apps/customer/src/next/public/page.tsx', "import { Exchange } from './exchange';"],
    ['apps/customer/src/features/more/a.tsx', "import { helpHref } from '../public';"],
    ['apps/invitation/src/main.tsx', "import bar from '../public/brand/bar.svg';"],
    [inNext, "import './publicity/a';"],
    [inNext, "// the page in './public/page' is built apart\nimport './ui';"],
  ])
    eq(checkReaderUse(code, rel), [], `${rel}: ${code}`);
});

const LOOK = 'apps/raycast/src/look.ts';
test('the Raycast extension: one file opens the reader of public accounts, and only to read the pasted address', () => {
  const look = readFileSync(join(process.cwd(), LOOK), 'utf8');
  const both = (text, rel) => [...checkReaderUse(text, rel), ...checkAsker(text, rel)];
  eq(both(look, LOOK), [], 'the look as it is');
  // Each of these is planted into the real file.
  for (const [what, from, to] of [
    ['an order', 'const exchange = ', "const order = { type: 'action', orders: [] };\n  const exchange = "],
    ['another write', 'const exchange = ', "const path = '/exchange';\n  const exchange = "],
    ['a private key', 'const exchange = ', "const privateKey = 'TEST';\n  const exchange = "],
    ['a signature', 'const exchange = ', 'const signature = sign(address);\n  const exchange = '],
    ['another host', 'const exchange = ', "const other = new WebSocket('wss://example.com/ws');\n  const exchange = "],
    ['a request of its own', 'const exchange = ', "await fetch('/info');\n  const exchange = "],
    ['a connection of its own', '{ thrift: notes }', '{ thrift: notes, connect: open }'],
    ['an address nobody entered', 'follow(exchange, address)', `follow(exchange, '0x${'1'.repeat(40)}')`],
    ['somebody else', 'follow(exchange, address)', 'follow(exchange, other)'],
    ['a second account', 'const source = ', 'follow(exchange, notes.other);\n  const source = '],
    ['the reader itself', 'import { cmp }', "import { AccountReader } from '@intafaced/account-reader';\nimport { cmp }"],
    ['another file of that page', 'import { cmp }', "import { Page } from '../../customer/src/next/public/page';\nimport { cmp }"],
    ['a package', 'import { cmp }', "import { privateKeyToAccount } from 'viem/accounts';\nimport { cmp }"],
    ['a file by a hidden name', 'const exchange = ', 'const more = await import(name);\n  const exchange = '],
  ]) {
    eq(look.includes(from), true, `there is a place for ${what}`);
    eq(
      both(
        look.replace(from, () => to),
        LOOK,
      ).length > 0,
      true,
      what,
    );
  }
  // No other file of the extension may do the same.
  for (const rel of [
    'apps/raycast/src/answer.ts',
    'apps/raycast/src/look2.ts',
    'apps/raycast/src/ui/look.ts',
    'apps/raycast/src/look.test.ts',
  ])
    eq(checkReaderUse("import { Exchange } from '../../customer/src/next/public/exchange';", rel).length, 1, rel);
  eq(checkAsker("import { look } from './look';", 'apps/raycast/src/answer.ts'), [], 'the answers look');
  eq(checkAsker("import { look } from '../look';", 'apps/raycast/src/ui/use-answer.ts').length, 1, 'a screen that looks by itself');
  const page = "const APP = 'https://beta.intafaced.com/walk-away';";
  eq(checkAsker(page, 'apps/raycast/src/words.ts'), [], 'the page a person opens');
  eq(checkAsker(page.replace('beta.intafaced', 'example'), 'apps/raycast/src/words.ts').length, 1, 'another page');
  eq(checkAsker(page, LOOK).length, 1, 'that page in the look');
});

test('the real network lies in one file that holds only facts, and only the locked start of the venue loads it', () => {
  const file = readFileSync('packages/venue-hyperliquid/src/real-network.ts', 'utf8');
  eq(checkRealNetwork(file), [], 'the file');
  for (const [from, to] of [
    ["'https://api.hyperliquid.xyz'", "'https://api.hyperliquid.xyz.example.com'"],
    ["'https://api.hyperliquid.xyz'", "process.env.HL_URL ?? 'https://api.hyperliquid.xyz'"],
    ["'https://api.hyperliquid.xyz'", "'https://api.' + 'hyperliquid.xyz'"],
    ["'https://api.hyperliquid.xyz'", '`https://api.hyperliquid.xyz`'],
    [
      "import { HL_MAINNET_SIGNING } from './signing.js';",
      "import { HL_MAINNET_SIGNING } from './signing.js';\nimport './http-server.js';",
    ],
    ['signing: HL_MAINNET_SIGNING', 'signing: signed()'],
    ['logRange: 200,', 'logRange: 200,\n        url: (() => fetch(1))(),'],
  ])
    eq(checkRealNetwork(file.replace(from, () => to)).length > 0, true, to);
  eq(checkRealNetwork(`${file}\nexport const again = HL_MAINNET;`).length > 0, true, 'a second way out of it');

  const venue = 'packages/venue-hyperliquid/src/';
  eq(checkLoadsReal("import { HL_MAINNET } from './real-network.js';", `${venue}start.ts`), [], 'the start');
  eq(checkLoadsReal("import { startFrom } from './start.js';", `${venue}serve.ts`), [], 'the process');
  eq(checkLoadsReal("import { begin } from './start.js';", 'services/svc-trade/src/index.ts'), [], "another service's own start");
  for (const [text, rel] of [
    ["export * from './real-network.js';", `${venue}index.ts`],
    ["const real = await import('./real-' + 'network.js');", `${venue}http-server.ts`],
    ["export * from './start.js';", `${venue}index.ts`],
    ["import { HL_MAINNET } from '../../../packages/venue-hyperliquid/src/real-network.js';", 'apps/customer/src/next/live/index.ts'],
    ["import { startFrom } from '@intafaced/venue-hyperliquid/dist/start.js';", 'services/svc-trade/src/index.ts'],
    ["const at = ['venue-hyperliquid', 'dist', 'real-network.js'];", 'tooling/scripts/a.mjs'],
    [
      '{ "name": "@intafaced/venue-hyperliquid", "exports": { "./real-network": "./dist/real-network.js" } }',
      'packages/venue-hyperliquid/package.json',
    ],
  ])
    eq(checkLoadsReal(text, rel).length, 1, `${rel}: ${text}`);
});

test('the real exchange: the scan finds a planted address wherever it stands', () => {
  const root = mkdtempSync(join(tmpdir(), 'boundary-'));
  const plant = {
    [DOOR]: doorText,
    'packages/market-reader/src/reader.ts': "import 'viem';",
    'packages/venue-hyperliquid/src/index.ts': "export * from './real-network.js';",
    'packages/venue-practice/src/index.ts': "export const URL = 'https://api.' + 'hyperliquid.xyz';",
    'packages/venue-practice/src/inside.ts': "import { askInfo } from '../../market-reader/src/door.js';",
    'packages/venue-practice/src/good.ts': "import { MarketReader } from '@intafaced/market-reader';",
    'packages/venue-practice/src/a.test.ts': "const url = 'https://api.hyperliquid.xyz';",
    'apps/customer/tests/a.pw.mjs': "const url = 'https://api.hyperliquid.xyz';",
    'apps/customer/src/app/wrapper.ts': "export { Exchange } from '../next/public/exchange';",
    'apps/customer/index.html': '<script type="module" src="/src/next/public/main.tsx"></script>',
    'apps/customer/walk-away.html': '<script type="module" src="/src/next/public/main.tsx"></script>',
    'tooling/scripts/a.mjs': "const url = 'https://api.hyperliquid.xyz';",
    'apps/raycast/src/ui/a.ts': "await fetch('/info');",
    'crates/a/src/lib.rs': 'const URL: &str = concat!("hyperliquid", ".xyz");',
    '.github/workflows/a.yml': 'env:\n  URL: https://api.hyperliquid.xyz',
    'docker-compose.yml': 'URL: https://api.hyperliquid.xyz',
    'packages/get-paid-contract/src/index.ts': "export * from './real-dollars.js';",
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
        'R-asker apps/raycast/src/ui/a.ts',
        'R-dollars packages/get-paid-contract/src/index.ts',
        'R-host .github/workflows/a.yml',
        'R-host apps/customer/tests/a.pw.mjs',
        'R-host crates/a/src/lib.rs',
        'R-host docker-compose.yml',
        'R-host packages/venue-hyperliquid/src/index.ts',
        'R-host packages/venue-practice/src/a.test.ts',
        'R-host packages/venue-practice/src/index.ts',
        'R-host tooling/scripts/a.mjs',
        'R-reader apps/customer/index.html',
        'R-reader apps/customer/src/app/wrapper.ts',
        'R-reader packages/market-reader/src/reader.ts',
        'R-reader packages/venue-practice/src/inside.ts',
      ],
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the real dollars of the payment link lie in one file, and only the two that stand behind a lock load it', () => {
  const file = readFileSync(REAL_DOLLARS, 'utf8');
  eq(checkRealDollars(file), [], 'the file');
  for (const [from, to] of [
    ["'0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'", `'0x${'d'.repeat(40)}'`],
    ['chainId: 8_453', 'chainId: 1'],
    ['chainId: 8_453', 'chainId: Number(process.env.CHAIN)'],
    ['} as const;', '} as const;\nexport const again = REAL_DOLLARS;'],
    ['export const', "import './index.js';\nexport const"],
  ])
    eq(checkRealDollars(file.replace(from, () => to)).length, 1, to);
  const loads = "import { REAL_DOLLARS } from '@intafaced/get-paid-contract/real-dollars';";
  for (const rel of ['services/svc-get-paid/src/env.ts', 'apps/customer/src/next/get-paid/may-sign.ts'])
    eq(checkLoadsDollars(loads, rel), [], rel);
  for (const [text, rel] of [
    [loads, 'apps/customer/src/next/live/pay/may-sign.ts'],
    [loads, 'services/svc-personal-pay/src/env.ts'],
    [loads, 'services/svc-get-paid/src/server.ts'],
    ["export * from './real-dollars.js';", 'packages/get-paid-contract/src/index.ts'],
    ["const at = await import('@intafaced/get-paid-contract/real-' + 'dollars');", 'services/svc-money/src/env.ts'],
    ["const at = ['get-paid-contract', 'dist', 'real-dollars.js'];", 'tooling/scripts/a.mjs'],
  ])
    eq(checkLoadsDollars(text, rel).length, 1, `${rel}: ${text}`);
  const at = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
  eq(checkLoadsDollars(`const USDC = '${at}';`, 'services/svc-protocol/src/embedded-wallet/real-sends.ts'), [], 'behind the same lock');
  eq(checkLoadsDollars(`// On Base: ${at}`, 'services/svc-personal-pay/src/env.ts'), [], 'a comment pays nobody');
  const list = 'packages/venue-hyperliquid/src/public-addresses.test.ts';
  const line = `  'token on Base': '${at}', // usdc\n`;
  eq(checkLoadsDollars(readFileSync(list, 'utf8'), list), [], 'the list of public addresses');
  const facts = 'packages/venue-hyperliquid/src/real-network.ts';
  const fact = `        token: '${at.toLowerCase()}',\n`;
  eq(checkLoadsDollars(`chainId: 8_453,\n${fact}`, facts), [], 'the one line of the venue’s facts');
  for (const [text, rel] of [
    [`${line}${line}`, list],
    [`${line}const USDC = '${at}';`, list],
    [`  'token': '${at}',\n`, list],
    [`${line}${loads}`, list],
    [line, 'packages/venue-hyperliquid/src/public-addresses.ts'],
    [`${fact}${fact}`, facts],
    [`${fact}const USDC = '${at}';`, facts],
    [`${fact}${loads}`, facts],
    [fact, 'packages/venue-hyperliquid/src/network.ts'],
  ])
    eq(checkLoadsDollars(text, rel).length, 1, `${rel}: ${text}`);
  for (const [text, rel] of [
    ["await import('@intafaced/get-paid-contract/' + ['real', 'dollars'].join('-'));", 'services/svc-money/src/env.ts'],
    ["const what = 'dollars'; await import(`@intafaced/get-paid-contract/real-${what}`);", 'services/svc-money/src/env.ts'],
    ["const all = '@intafaced/get-paid-contract'; await import(`${all}/real-${what}`);", 'services/svc-money/src/env.ts'],
    ["const all = '@intafaced/get-paid-contract'; await import(all + end);", 'services/svc-money/src/env.ts'],
    ["import.meta.glob('../../../../../packages/get-paid-contract/src/real-*.ts')", 'apps/customer/src/next/live/a.ts'],
    [`const USDC = '${at}';`, 'services/svc-personal-pay/src/env.ts'],
    [`const USDC = '${at.toLowerCase()}';`, 'apps/customer/src/next/live/pay/index.ts'],
    [`const USDC = '${at.slice(0, 20)}' + '${at.slice(20)}';`, 'services/svc-get-paid/src/server.ts'],
    [`USDC: ${at}`, 'docker-compose.apps.yml'],
    [`${loads}\nexport const DOLLARS = REAL_DOLLARS;`, 'services/svc-get-paid/src/env.ts'],
    [`${loads}\nexport { REAL_DOLLARS };`, 'apps/customer/src/next/get-paid/may-sign.ts'],
    [`${loads}\nexport const at = { ...REAL_DOLLARS };`, 'services/svc-get-paid/src/env.ts'],
  ])
    eq(checkLoadsDollars(text, rel).length, 1, `${rel}: ${text}`);
});
