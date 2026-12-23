import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  FUNDS_LABEL,
  GuardError,
  LOAN_RESERVE_AMOUNT,
  P2P_METHOD_ID,
  TEST_EARN,
  TEST_HOUSE_INVENTORY,
  TEST_LOANS,
  applyAll,
  guardSeed,
  main,
  toWire,
} from './local-test-seed.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..', '..');
const SCALE = 10n ** 18n;
const PROD_URL = 'postgres://prod:secret@db.prod.example.com:5432/intafaced';

function parseAmount(input) {
  if (typeof input === 'bigint') return input;
  if (typeof input !== 'string' || !/^\d+(\.\d+)?$/.test(input)) throw new Error(`bad amount ${input}`);
  const [whole, frac = ''] = input.split('.');
  return BigInt(whole) * SCALE + BigInt(frac.padEnd(18, '0').slice(0, 18));
}

function formatAmount(value) {
  const abs = value < 0n ? -value : value;
  const whole = abs / SCALE;
  const frac = (abs % SCALE).toString().padStart(18, '0').replace(/0+$/, '');
  const text = frac ? `${whole}.${frac}` : `${whole}`;
  return value < 0n ? `-${text}` : text;
}

function tmp() {
  return mkdtempSync(path.join(tmpdir(), 'local-test-seed-'));
}

function marker(over = {}) {
  return {
    kind: 'intafaced-local-test-stack',
    ports: { postgres: 15460, ledger: 14501, ...over.ports },
    database: {
      host: '127.0.0.1',
      port: 15460,
      name: 'intafaced_local_test',
      ...over.database,
    },
  };
}

function writeState(dir, mark, secrets) {
  writeFileSync(path.join(dir, 'LOCAL-TEST-STACK.json'), JSON.stringify(mark));
  writeFileSync(path.join(dir, 'secrets.json'), JSON.stringify({ pgService: 'fixture-secret', databaseUrl: PROD_URL, ...secrets }));
}

function spyIo() {
  const io = {
    writes: 0,
    connects: 0,
    existsSync: (file) => statExists(file),
    readFileSync: (file, enc) => readFileSync(file, enc),
    writeFileSync() {
      io.writes += 1;
      throw new Error('write');
    },
    connect() {
      io.connects += 1;
      throw new Error('connect');
    },
  };
  return io;
}

function statExists(file) {
  try {
    statSync(file);
    return true;
  } catch {
    return false;
  }
}

function listing(dir) {
  if (!statExists(dir)) return [];
  return readdirSync(dir)
    .sort()
    .map((name) => {
      const st = statSync(path.join(dir, name));
      return `${name}:${st.size}`;
    });
}

function envProxy(base) {
  let hostileReads = 0;
  const env = new Proxy(base, {
    get(target, prop) {
      if (prop === 'DATABASE_URL' || prop === 'LEDGER_URL') {
        hostileReads += 1;
        return PROD_URL;
      }
      return target[prop];
    },
  });
  return {
    env,
    get hostileReads() {
      return hostileReads;
    },
  };
}

async function refused(dir, env) {
  const io = spyIo();
  const before = listing(dir);
  const errors = [];
  let loaded = 0;
  let thrown;
  try {
    guardSeed(env, dir, io);
  } catch (err) {
    thrown = err;
  }
  const code = await main(['apply', '--state', dir], env, {
    io,
    log: (line) => errors.push(line),
    load() {
      loaded += 1;
      throw new Error('connected');
    },
  });
  assert.equal(io.writes, 0);
  assert.equal(io.connects, 0);
  assert.equal(loaded, 0);
  assert.deepEqual(listing(dir), before);
  assert.equal(code, 2);
  assert.ok(thrown instanceof GuardError);
  return { thrown, errors };
}

function railBoundary(assetId) {
  return { ownerType: 'treasury', ownerId: 'rail:local-test', assetId, kind: 'available' };
}

function marketMaker(assetId) {
  return { ownerType: 'house', ownerId: 'market-maker', assetId, kind: 'available' };
}

function userAvailable(userId, assetId) {
  return { ownerType: 'user', ownerId: userId, assetId, kind: 'available' };
}

function accountKey(account) {
  return [account.ownerType, account.ownerId, account.assetId, account.kind, account.purpose ?? ''].join('\0');
}

function recipesFixture() {
  return {
    deposit({ userId, assetId, amount, rail, railRef }) {
      return {
        idempotencyKey: `deposit:${rail}:${railRef}`,
        module: 'ledger',
        reason: 'deposit.credited',
        meta: { rail, railRef },
        entries: [
          { account: { ownerType: 'treasury', ownerId: `rail:${rail}`, assetId, kind: 'available' }, direction: 'credit', amount },
          { account: userAvailable(userId, assetId), direction: 'debit', amount },
        ],
      };
    },
    earnPoolFund({ poolId, fundingId, assetId, amount, from }) {
      return {
        idempotencyKey: `bank.earn.fund:${poolId}:${fundingId}`,
        module: 'bank',
        reason: 'bank.earn.pool.funded',
        meta: { poolId, fundingId },
        entries: [
          {
            account: from ?? { ownerType: 'house', ownerId: 'fees:bank', assetId, kind: 'available' },
            direction: 'credit',
            amount,
          },
          { account: { ownerType: 'module', ownerId: `bank:earn:${poolId}`, assetId, kind: 'available' }, direction: 'debit', amount },
        ],
      };
    },
    loanReserveFund({ fundingId, debtAssetId, amount, from }) {
      return {
        idempotencyKey: `bank.loan.reserve.fund:${debtAssetId}:${fundingId}`,
        module: 'bank',
        reason: 'loan.reserve.funded',
        meta: { fundingId },
        entries: [
          {
            account: from ?? { ownerType: 'house', ownerId: 'fees:bank', assetId: debtAssetId, kind: 'available' },
            direction: 'credit',
            amount,
          },
          {
            account: { ownerType: 'module', ownerId: 'bank:loan-reserve', assetId: debtAssetId, kind: 'available' },
            direction: 'debit',
            amount,
          },
        ],
      };
    },
    marketMakerSeedFund({ assetId, amount, seedId, rail }) {
      return {
        idempotencyKey: `mm.seed.fund:${seedId}:${assetId}`,
        module: 'trade',
        reason: 'mm.seed.funded',
        meta: { seedId, rail },
        entries: [
          { account: railBoundary(assetId), direction: 'credit', amount },
          { account: marketMaker(assetId), direction: 'debit', amount },
        ],
      };
    },
  };
}

function earnService() {
  const pools = [];
  return {
    pools,
    async listPools(_asset, limit) {
      if (typeof limit !== 'number') {
        const err = new Error('limit unset');
        err.code = 'bank.earn_pools_list_limit_unset';
        throw err;
      }
      const open = pools.filter((pool) => pool.status === 'open');
      if (open.length === 0) {
        const err = new Error('No earn rates are configured');
        err.code = 'bank.earn_rate_unset';
        throw err;
      }
      return open.map((pool) => ({ ...pool }));
    },
    async createPool(input) {
      if (input.assetId === 'IFC') {
        const err = new Error('IFC is staked through svc-token, not through bank earn pools');
        err.code = 'bank.native_asset_not_earnable';
        throw err;
      }
      const row = {
        id: `pool-${pools.length + 1}`,
        assetId: input.assetId,
        kind: input.kind,
        name: input.name,
        aprBps: input.aprBps,
        termDays: input.termDays ?? null,
        status: 'open',
      };
      pools.push(row);
      return { ...row };
    },
  };
}

function loanService() {
  const products = [];
  return {
    products,
    async listProducts(_asset, limit) {
      if (typeof limit !== 'number') {
        const err = new Error('limit unset');
        err.code = 'bank.loan_products_list_limit_unset';
        throw err;
      }
      return products.filter((product) => product.status === 'open').map((product) => ({ ...product }));
    },
    async createProduct(input) {
      const policy = input.policy;
      const ordered =
        input.maxLtvBps < policy.marginCallLtvBps &&
        policy.marginCallLtvBps < policy.liquidationLtvBps &&
        policy.liquidationLtvBps <= policy.insolvencyLtvBps &&
        policy.targetLtvBps < policy.marginCallLtvBps &&
        policy.maxTrancheBps > 0 &&
        policy.maxTrancheBps <= 10000 &&
        policy.graceSeconds >= 0;
      if (!ordered || input.debtAssetId === input.collateralAssetId) {
        const err = new Error('Incoherent policy');
        err.code = 'bank.policy_incoherent';
        throw err;
      }
      const row = { id: `product-${products.length + 1}`, name: input.name, status: 'open', ...input };
      products.push(row);
      return { ...row };
    },
  };
}

function instrumentService() {
  const rows = new Map();
  const keyOf = (methodId, country) => `${methodId}\0${country}`;
  return {
    rows,
    async registerMethodSchema(input) {
      const key = keyOf(input.methodId, input.country);
      const row = {
        methodId: input.methodId,
        country: input.country,
        label: input.label,
        fields: input.fields,
        enabled: input.enabled ?? true,
      };
      rows.set(key, row);
      return { ...row };
    },
    async setMethodSchemaEnabled(methodId, country, enabled, reason) {
      if (!enabled && !reason) {
        const err = new Error('Retiring a payment method needs a reason');
        err.code = 'p2p.delist_reason_required';
        throw err;
      }
      const row = rows.get(keyOf(methodId, country));
      if (!row) {
        const err = new Error(`No schema for "${methodId}" in ${country}`);
        err.code = 'p2p.instrument_method_unknown';
        throw err;
      }
      row.enabled = enabled;
      return { ...row };
    },
    async enabledMethodKeys() {
      return new Set([...rows.values()].filter((row) => row.enabled).map((row) => row.methodId));
    },
    async findMethod(methodId, country) {
      const row = rows.get(keyOf(methodId, country));
      return row ? { ...row } : null;
    },
  };
}

function memoryLedger() {
  const seen = new Map();
  const balances = new Map();
  const attempts = [];
  return {
    attempts,
    balances,
    async post(wire) {
      const canonical = JSON.stringify(wire);
      const prev = seen.get(wire.idempotencyKey);
      if (prev) {
        if (prev.canonical !== canonical) {
          const err = new Error('idempotency conflict');
          err.code = 'ledger.idempotency_conflict';
          throw err;
        }
        attempts.push({ wire, noop: true });
        return { txId: prev.txId, noop: true };
      }
      const houseInventory = wire.entries.some((entry) => entry.account.ownerType === 'house' && entry.account.ownerId === 'market-maker');
      if (houseInventory) {
        for (const entry of wire.entries) {
          if (entry.account.ownerType === 'user') throw new Error('user account touched');
        }
      }
      const pending = new Map();
      for (const entry of wire.entries) {
        const key = accountKey(entry.account);
        const amount = parseAmount(entry.amount);
        const signed = entry.direction === 'debit' ? amount : -amount;
        const slot = pending.get(key) ?? { ownerType: entry.account.ownerType, next: balances.get(key) ?? 0n };
        slot.next += signed;
        pending.set(key, slot);
      }
      for (const slot of pending.values()) {
        if (slot.ownerType !== 'treasury' && slot.next < 0n) {
          const err = new Error('insufficient funds');
          err.code = 'ledger.insufficient_funds';
          throw err;
        }
      }
      for (const [key, slot] of pending) balances.set(key, slot.next);
      const txId = `tx-${seen.size + 1}`;
      seen.set(wire.idempotencyKey, { canonical, txId });
      attempts.push({ wire, noop: false });
      return { txId, noop: false };
    },
    async balance(query) {
      const value = balances.get(accountKey(query)) ?? 0n;
      return { amount: formatAmount(value) };
    },
  };
}

function world() {
  const earn = earnService();
  const loans = loanService();
  const instruments = instrumentService();
  const ledger = memoryLedger();
  const deps = {
    earn,
    loans,
    instruments,
    ledger,
    recipes: recipesFixture(),
    userAvailable,
    parseAmount,
    formatAmount,
    async readPools(names) {
      return earn.pools.filter((pool) => names.includes(pool.name)).map((pool) => ({ ...pool }));
    },
    async readPoolById(poolId) {
      const pool = earn.pools.find((row) => row.id === poolId);
      return pool ? { ...pool } : null;
    },
    async readProducts(names) {
      return loans.products.filter((product) => names.includes(product.name)).map((product) => ({ ...product }));
    },
    async closePools(names) {
      let n = 0;
      for (const pool of earn.pools) {
        if (names.includes(pool.name) && pool.status !== 'closed') {
          pool.status = 'closed';
          n += 1;
        }
      }
      return n;
    },
    async closeProducts(names) {
      let n = 0;
      for (const product of loans.products) {
        if (names.includes(product.name) && product.status !== 'closed') {
          product.status = 'closed';
          n += 1;
        }
      }
      return n;
    },
  };
  return { deps, earn, loans, instruments, ledger };
}

test('guard: LOCAL_TEST missing refuses, writes nothing, opens nothing', async () => {
  const dir = tmp();
  try {
    writeState(dir, marker());
    const { thrown, errors } = await refused(dir, {});
    assert.match(thrown.message, /LOCAL_TEST=1/);
    assert.match(errors.join('\n'), /refusing:/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('guard: LOCAL_TEST=true refuses, writes nothing, opens nothing', async () => {
  const dir = tmp();
  try {
    writeState(dir, marker());
    const { thrown } = await refused(dir, { LOCAL_TEST: 'true' });
    assert.match(thrown.message, /exactly "1"/);
    assert.match(thrown.message, /true/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('guard: missing marker refuses, writes nothing, opens nothing', async () => {
  const dir = tmp();
  try {
    const { thrown } = await refused(dir, { LOCAL_TEST: '1' });
    assert.match(thrown.message, /marker/);
    assert.match(thrown.message, /not found/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('guard: wrong marker kind refuses, writes nothing, opens nothing', async () => {
  const dir = tmp();
  try {
    writeState(dir, marker());
    const bad = marker();
    bad.kind = 'production-stack';
    writeFileSync(path.join(dir, 'LOCAL-TEST-STACK.json'), JSON.stringify(bad));
    const { thrown } = await refused(dir, { LOCAL_TEST: '1' });
    assert.match(thrown.message, /not a local test stack marker/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('guard: non-loopback host refuses, writes nothing, opens nothing', async () => {
  const dir = tmp();
  try {
    writeState(dir, marker({ database: { host: 'db.prod.example.com', port: 15460, name: 'intafaced_local_test' } }));
    const { thrown } = await refused(dir, { LOCAL_TEST: '1' });
    assert.match(thrown.message, /not loopback/);
    assert.match(thrown.message, /db\.prod\.example\.com/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('guard: wrong postgres port refuses, writes nothing, opens nothing', async () => {
  const dir = tmp();
  try {
    writeState(dir, marker({ database: { host: '127.0.0.1', port: 5432, name: 'intafaced_local_test' } }));
    const { thrown } = await refused(dir, { LOCAL_TEST: '1' });
    assert.match(thrown.message, /5432/);
    assert.match(thrown.message, /15460/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('guard: NODE_ENV=production refuses, writes nothing, opens nothing', async () => {
  const dir = tmp();
  try {
    writeState(dir, marker());
    const { thrown } = await refused(dir, { LOCAL_TEST: '1', NODE_ENV: 'production' });
    assert.match(thrown.message, /NODE_ENV is "production"/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('guard: APP_ENV=staging refuses, writes nothing, opens nothing', async () => {
  const dir = tmp();
  try {
    writeState(dir, marker());
    const { thrown } = await refused(dir, { LOCAL_TEST: '1', APP_ENV: 'staging' });
    assert.match(thrown.message, /APP_ENV/);
    assert.match(thrown.message, /staging/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('guard: a production DATABASE_URL in the environment is ignored', () => {
  const dir = tmp();
  try {
    writeState(dir, marker());
    const io = spyIo();
    const before = listing(dir);
    const { env, hostileReads } = envProxy({ LOCAL_TEST: '1' });
    const plan = guardSeed(env, dir, io);
    assert.equal(hostileReads, 0);
    assert.equal(io.writes, 0);
    assert.equal(io.connects, 0);
    assert.deepEqual(listing(dir), before);
    for (const url of [plan.bankUrl, plan.p2pUrl]) {
      assert.equal(url.includes('prod.example.com'), false);
      assert.equal(url.includes('DATABASE_URL'), false);
      const parsed = new URL(url);
      assert.equal(parsed.hostname, '127.0.0.1');
      assert.equal(parsed.port, '15460');
    }
    assert.equal(new URL(plan.bankUrl).username, 'svc_bank');
    assert.equal(new URL(plan.p2pUrl).username, 'svc_p2p');
    assert.equal(plan.ledgerUrl, 'http://127.0.0.1:14501');
    assert.equal(plan.ledgerUrl.includes('prod.example.com'), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('guard: a fixture marker on loopback passes, including localhost', () => {
  const dir = tmp();
  const other = tmp();
  try {
    writeState(dir, marker());
    const io = spyIo();
    const plan = guardSeed({ LOCAL_TEST: '1' }, dir, io);
    assert.equal(io.writes, 0);
    assert.equal(io.connects, 0);
    assert.equal(new URL(plan.bankUrl).hostname, '127.0.0.1');
    assert.equal(new URL(plan.ledgerUrl).hostname, '127.0.0.1');
    writeState(other, marker({ database: { host: 'localhost', port: 15460, name: 'intafaced_local_test' } }));
    const local = guardSeed({ LOCAL_TEST: '1', APP_ENV: 'dev', NODE_ENV: 'development' }, other, spyIo());
    assert.equal(new URL(local.bankUrl).hostname, 'localhost');
    assert.equal(guardSeed({ LOCAL_TEST: '1', APP_ENV: 'test' }, dir, spyIo()).ledgerUrl, 'http://127.0.0.1:14501');
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(other, { recursive: true, force: true });
  }
});

test('money tables are decimal strings and the seed does not touch service trees', () => {
  for (const row of TEST_HOUSE_INVENTORY) assert.equal(typeof row.amount, 'string');
  for (const row of TEST_EARN) assert.equal(typeof row.reserve, 'string');
  assert.equal(typeof LOAN_RESERVE_AMOUNT, 'string');
  const wire = toWire(
    {
      idempotencyKey: 'k',
      module: 'trade',
      reason: 'mm.seed.funded',
      meta: { seedId: 's' },
      entries: [{ account: marketMaker('BTC'), direction: 'debit', amount: parseAmount('100') }],
    },
    formatAmount,
  );
  assert.equal(wire.meta.label, FUNDS_LABEL);
  assert.equal(wire.entries[0].amount, '100');

  const needles = ['local-test-seed', 'TEST_HOUSE_INVENTORY', 'local_test_bank', 'LOCAL-TEST-seed-house', 'TEST_EARN'];
  const skip = new Set(['node_modules', 'dist', '.git', 'coverage', '.turbo', 'vendor']);
  const notShipped = (name) => /\.(test|spec|pw)\.[cm]?[jt]sx?$/.test(name) || name.endsWith('.md');
  const hits = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (skip.has(name)) continue;
      const full = path.join(dir, name);
      const st = statSync(full);
      if (st.isDirectory()) walk(full);
      else if (st.isFile() && st.size < 2_000_000 && !notShipped(name)) {
        let text;
        try {
          text = readFileSync(full, 'utf8');
        } catch {
          continue;
        }
        for (const needle of needles) {
          if (text.includes(needle)) hits.push(`${path.relative(repo, full)}: ${needle}`);
        }
      }
    }
  };
  for (const tree of ['services', 'apps', 'packages']) walk(path.join(repo, tree));
  assert.deepEqual(hits, []);
});

function custodyOffLedger(ledger) {
  const refused = [];
  const post = ledger.post.bind(ledger);
  ledger.post = async (wire) => {
    if (wire.entries.some((e) => e.account.ownerType === 'user' || e.account.ownerType === 'subaccount')) {
      refused.push(wire.idempotencyKey);
      const err = new Error('ledger post refused (412): ledger.custody_layer_off');
      err.code = 'ledger.custody_layer_off';
      throw err;
    }
    return post(wire);
  };
  return refused;
}

test('custody off: apply posts nothing to a person account, leaves earn and loans out, loads house inventory and P2P', async () => {
  const { deps, earn, loans, ledger } = world();
  const refused = custodyOffLedger(ledger);
  const report = await applyAll(deps, { custodyLayer: 'off' });
  assert.deepEqual(refused, []);
  assert.ok(ledger.attempts.length > 0);
  for (const attempt of ledger.attempts)
    for (const entry of attempt.wire.entries)
      assert.ok(!['user', 'subaccount'].includes(entry.account.ownerType), attempt.wire.idempotencyKey);
  assert.equal(earn.pools.length, 0);
  assert.equal(loans.products.length, 0);
  assert.equal(report.house.posted, TEST_HOUSE_INVENTORY.length);
  assert.equal(report.p2p.methodId, P2P_METHOD_ID);
  assert.match(report.lines[0], /earn pools: not loaded: custody off/);
  assert.match(report.lines[1], /loan products: not loaded: custody off/);
});

test('custody on: apply still funds earn and loans through the TEST funder, as before', async () => {
  const { deps, earn, loans, ledger } = world();
  const report = await applyAll(deps, { custodyLayer: 'on' });
  assert.equal(report.earn.created, TEST_EARN.length);
  assert.equal(earn.pools.length, TEST_EARN.length);
  assert.equal(loans.products.length, TEST_LOANS.length);
  assert.ok(ledger.attempts.some((a) => a.wire.entries.some((e) => e.account.ownerType === 'user')));
});

test('custody off: main reads the running ledger record, so apply skips the funder and fund-earn-pool refuses typed', async () => {
  const dir = tmp();
  try {
    writeState(dir, marker());
    mkdirSync(path.join(dir, 'run'));
    writeFileSync(path.join(dir, 'run', 'processes.json'), JSON.stringify({ ledger: { pid: 1, custodyLayer: 'off' } }));
    assert.equal(guardSeed({ LOCAL_TEST: '1' }, dir).custodyLayer, 'off');
    const { deps, ledger } = world();
    const refused = custodyOffLedger(ledger);
    const out = [];
    const code = await main(['apply', '--state', dir], { LOCAL_TEST: '1' }, { deps, out: (line) => out.push(line), log: () => {} });
    assert.equal(code, 0);
    assert.deepEqual(refused, []);
    assert.ok(out.some((line) => /earn pools: not loaded: custody off/.test(line)));
    const errors = [];
    const before = ledger.attempts.length;
    const refusedCode = await main(
      ['fund-earn-pool', 'pool-1', '25', 'ref1', '--state', dir],
      { LOCAL_TEST: '1' },
      { deps, log: (l) => errors.push(l) },
    );
    assert.equal(refusedCode, 2);
    assert.match(errors.join('\n'), /local_test\.custody_layer_off: fund-earn-pool/);
    assert.equal(ledger.attempts.length, before);
    writeFileSync(path.join(dir, 'run', 'processes.json'), JSON.stringify({ ledger: { pid: 1 } }));
    assert.equal(guardSeed({ LOCAL_TEST: '1' }, dir).custodyLayer, 'off');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
