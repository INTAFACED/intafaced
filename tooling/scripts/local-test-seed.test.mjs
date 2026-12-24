import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { FUNDS_LABEL, GuardError, P2P_METHOD_ID, applyAll, guardSeed, main } from './local-test-seed.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..', '..');
const PROD_URL = 'postgres://prod:secret@db.prod.example.com:5432/intafaced';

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
    assert.equal(plan.p2pUrl.includes('prod.example.com'), false);
    assert.equal(plan.p2pUrl.includes('DATABASE_URL'), false);
    const parsed = new URL(plan.p2pUrl);
    assert.equal(parsed.hostname, '127.0.0.1');
    assert.equal(parsed.port, '15460');
    assert.equal(parsed.username, 'svc_p2p');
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
    assert.equal(new URL(plan.p2pUrl).hostname, '127.0.0.1');
    writeState(other, marker({ database: { host: 'localhost', port: 15460, name: 'intafaced_local_test' } }));
    const local = guardSeed({ LOCAL_TEST: '1', APP_ENV: 'dev', NODE_ENV: 'development' }, other, spyIo());
    assert.equal(new URL(local.p2pUrl).hostname, 'localhost');
    assert.equal(new URL(guardSeed({ LOCAL_TEST: '1', APP_ENV: 'test' }, dir, spyIo()).p2pUrl).hostname, '127.0.0.1');
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(other, { recursive: true, force: true });
  }
});

test('the seed does not touch service trees', () => {
  const needles = ['local-test-seed', 'local_test_bank'];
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

test('apply loads the TEST P2P method and nothing in our ledger; status reads it back; unseed switches it off', async () => {
  const dir = tmp();
  try {
    writeState(dir, marker());
    const deps = { instruments: instrumentService() };
    const run = async (command) => {
      const out = [];
      const code = await main([command, '--state', dir], { LOCAL_TEST: '1' }, { deps, out: (line) => out.push(line), log: () => {} });
      assert.equal(code, 0);
      return out;
    };
    assert.equal((await run('status'))[0], 'LOCAL TEST content — nothing seeded');
    assert.deepEqual(await run('apply'), [`p2p method: ${P2P_METHOD_ID}`, FUNDS_LABEL]);
    assert.ok((await run('status')).some((line) => line.startsWith(`  ${P2P_METHOD_ID}  enabled  `)));
    assert.deepEqual(await run('unseed'), [`p2p method ${P2P_METHOD_ID}: disabled`]);
    assert.match((await applyAll(deps, { p2pOff: true })).lines[0], /svc-p2p is off in this profile/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
