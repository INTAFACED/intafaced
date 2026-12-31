import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PUBLIC_ORIGIN } from '../beta/beta-front.mjs';
import {
  cmdRevive,
  localTestServiceEnvs,
  prepareCardFiles,
  testCardBank,
  adapterHealthRow,
  cardBankEnv,
  healthAllOk,
  syncIssuer,
  stopNames,
} from './local-test-stack.mjs';
import { STACK_PORTS as PORTS } from './local-test-facts.mjs';

const issuer = 'test-card-issuer';
const base = {
  APP_ENV: 'dev',
  NODE_ENV: 'development',
  BANK_TEST_PARTNER: 'test',
  BANK_CARD_ISSUER: 'card-sim',
  HTTP_PORT: String(PORTS.bank),
  HTTP_HOST: '127.0.0.1',
};
const bank = { ...base, BANK_TEST_PARTNER_WRITES: 'tools' };
test('the local test bank and the designated public test site use only their own adapter', () => {
  const local = testCardBank(base, null);
  assert.equal(local.RAIL_ISSUER, 'stand-in');
  assert.equal(local.RAIL_ISSUER_URL, 'http://127.0.0.1:' + PORTS[issuer]);
  assert.equal(localTestServiceEnvs().find((x) => x.name === 'bank').env.RAIL_ISSUER_URL, local.RAIL_ISSUER_URL);
  const composeBank = localTestServiceEnvs(undefined, { compose: true }).find((x) => x.name === 'bank').env;
  for (const key of Object.keys(local)) assert.equal(composeBank[key], undefined);
  assert.deepEqual(testCardBank(bank, PUBLIC_ORIGIN), local);
  assert.deepEqual(testCardBank(bank, 'https://example.com'), {});
  assert.deepEqual(testCardBank(bank, PUBLIC_ORIGIN + '.example.com'), {});
  assert.deepEqual(testCardBank({ ...bank, OTHER_FEATURE_SETTING: 'on' }, PUBLIC_ORIGIN), local);
});
test('the issuer needs the local test bank and the public bank keeps its tools restriction', () => {
  for (const [key, value] of Object.entries({
    APP_ENV: 'production',
    NODE_ENV: 'production',
    HTTP_HOST: 'example.com',
    HTTP_PORT: '1',
    BANK_TEST_PARTNER: '',
    BANK_TEST_PARTNER_WRITES: '',
    BANK_CARD_ISSUER: 'other',
    RAIL_ISSUER_URL: 'http://127.0.0.1:1234',
    RAIL_ISSUER_SECRET_FILE: '/tmp/another-file',
  })) {
    assert.throws(() => testCardBank({ ...bank, [key]: value }, PUBLIC_ORIGIN), /TEST bank/, key);
  }
  assert.throws(() => testCardBank(base, PUBLIC_ORIGIN), /TEST bank/);
});
test('only regular private files at the stack’s canonical location are reused', (t) => {
  const state = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'adapter-')));
  t.after(() => fs.rmSync(state, { recursive: true, force: true }));
  const data = path.join(state, 'data'),
    file = path.join(data, issuer + '.signing');
  fs.mkdirSync(data, { mode: 0o700 });
  prepareCardFiles(state);
  const first = fs.statSync(file);
  assert.equal(first.mode & 0o777, 0o600);
  prepareCardFiles(state);
  assert.equal(fs.statSync(file).ino, first.ino);
  fs.symlinkSync(state, path.join(state, 'alias'));
  assert.throws(() => prepareCardFiles(path.join(state, 'alias')));
  fs.chmodSync(file, 0o644);
  assert.throws(() => prepareCardFiles(state));
  fs.chmodSync(file, 0o600);
  fs.linkSync(file, path.join(data, 'second'));
  assert.throws(() => prepareCardFiles(state));
  fs.unlinkSync(path.join(data, 'second'));
  for (const suffix of ['.sqlite', '.sqlite-wal', '.sqlite-shm', '.sqlite-journal']) {
    const link = path.join(data, issuer + suffix);
    fs.symlinkSync(file, link);
    assert.throws(() => prepareCardFiles(state));
    fs.unlinkSync(link);
  }
  fs.unlinkSync(file);
  fs.symlinkSync(path.join(state, 'outside'), file);
  assert.throws(() => prepareCardFiles(state));
});
test('reviving the test bank brings the adapter up first and never starts it twice', async () => {
  const order = [],
    procs = {};
  const run = async (names) =>
    cmdRevive(names, {
      take: async () => {},
      refuse: async () => {},
      procs: () => procs,
      alive: Boolean,
      defs: () => [{ name: 'bank', rust: true }],
      issuer: async () => {
        procs[issuer] = {};
        order.push(issuer);
      },
      service: async (d) => {
        procs[d.name] = {};
        order.push(d.name);
      },
    });
  await run(['bank', issuer]);
  await run(['bank']);
  assert.deepEqual(order, [issuer, 'bank']);
  delete procs[issuer];
  await run([issuer]);
  assert.deepEqual(order, [issuer, 'bank', issuer]);
});
test('start, switch, health, restart and stop use the same adapter', () => {
  const source = fs.readFileSync(new URL('./local-test-stack.mjs', import.meta.url), 'utf8');
  const body = (name) => source.split('function ' + name + '(')[1].split('\n}')[0];
  for (const name of ['cmdStart', 'cmdSwitch', 'healthTable', 'restartNames', 'cmdStop', 'cmdRevive'])
    assert.match(body(name), /ISSUER|issuerPart/, name);
  assert.doesNotMatch(source, /counterSwitch|LOCAL_STACK_TEST_CARD_ISSUER|LOCAL_STACK_BETA_CARD_COUNTER|startCardIssuer/);
  assert.match(body('cmdSwitch'), /issuerPart\(\)/);
  assert.match(body('cmdStart'), /syncIssuer\(/);
  assert.match(body('syncIssuer'), /startAdapter\(issuerPart\(\)/);
});

for (const warm of [false, true])
  for (const fault of ['file', 'setting']) {
    test(`a wrong card ${fault} closes only cards on a ${warm ? 'running' : 'fresh'} stack`, async (t) => {
      const state = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'counter-')));
      t.after(() => fs.rmSync(state, { recursive: true, force: true }));
      fs.mkdirSync(path.join(state, 'data'), { mode: 0o700 });
      const file = path.join(state, 'data', issuer + '.signing');
      const procs = {};
      const run = async (settings) => {
        const env = cardBankEnv(settings, PUBLIC_ORIGIN, state);
        await syncIssuer(env, {
          rec: procs[issuer],
          start: () => {
            procs[issuer] = { pid: 12 };
          },
          stop: (name) => {
            delete procs[name];
          },
        });
        procs.bank = { pid: 23, cardClosed: env.RAIL_ISSUER_STATUS === 'unavailable' };
        procs.ledger ??= { pid: 34 };
        return env;
      };
      if (warm) {
        assert.equal((await run(bank)).RAIL_ISSUER, 'stand-in');
        assert.ok(procs[issuer]);
      }
      if (fault === 'file') {
        if (!warm) prepareCardFiles(state);
        fs.chmodSync(file, 0o644);
      }
      const env = await run(fault === 'file' ? bank : { ...bank, RAIL_ISSUER_URL: 'https://example.com' });
      assert.equal(env.HTTP_PORT, bank.HTTP_PORT);
      assert.equal(env.BANK_TEST_PARTNER, 'test');
      assert.equal(env.RAIL_ISSUER_STATUS, 'unavailable');
      for (const k of ['RAIL_ISSUER', 'RAIL_ISSUER_URL', 'RAIL_ISSUER_SECRET_FILE', 'RAIL_MAKER']) assert.equal(env[k], undefined);
      assert.equal(procs[issuer], undefined);
      const row = await adapterHealthRow(issuer, { procs, wanted: { [issuer]: true }, state });
      assert.match(row[3], /off .*cards closed/);
      assert.equal(healthAllOk([row]), true);
      if (fault === 'file') fs.chmodSync(file, 0o600);
      assert.equal((await run(bank)).RAIL_ISSUER, 'stand-in');
      assert.ok(procs[issuer]);
    });
  }

test('a till with rejected files and a running issuer closes both sides together, then reopens them together', async (t) => {
  const state = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'counter-')));
  t.after(() => fs.rmSync(state, { recursive: true, force: true }));
  fs.mkdirSync(path.join(state, 'data'), { mode: 0o700 });
  prepareCardFiles(state);
  const db = path.join(state, 'data', issuer + '.sqlite');
  fs.writeFileSync(db, '', { mode: 0o600 });
  fs.chmodSync(db, 0o640);
  const procs = { [issuer]: { pid: 12 }, bank: { pid: 23 } };
  const row = await adapterHealthRow(issuer, { procs, wanted: { [issuer]: true }, state, alive: Boolean });
  assert.equal(row[2], 12);
  assert.match(row[3], /still running/);
  assert.equal(healthAllOk([row]), false);
  const steps = [];
  const bringBack = () =>
    cmdRevive([issuer], {
      take: async () => {},
      refuse: async () => {},
      procs: () => procs,
      alive: Boolean,
      defs: () => [{ name: 'bank', rust: true, env: () => cardBankEnv(bank, PUBLIC_ORIGIN, state) }],
      issuer: (env) =>
        syncIssuer(env, {
          rec: procs[issuer],
          stop: () => {
            delete procs[issuer];
            steps.push('closed');
          },
          start: () => {
            procs[issuer] = { pid: 14 };
            steps.push('ready');
          },
        }),
      service: (def) => {
        const closed = def.env().RAIL_ISSUER_STATUS === 'unavailable';
        procs.bank = { pid: 24, cardClosed: closed };
        steps.push(closed ? 'bank without cards' : 'bank with cards');
      },
    });
  await bringBack();
  assert.deepEqual(steps, ['closed', 'bank without cards']);
  fs.chmodSync(db, 0o600);
  await bringBack();
  assert.deepEqual(steps, ['closed', 'bank without cards', 'ready', 'bank with cards']);
});

test('damaged storage closes cards alone and cannot impersonate a closed bank setting', async (t) => {
  const state = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'counter-')));
  t.after(() => fs.rmSync(state, { recursive: true, force: true }));
  fs.mkdirSync(path.join(state, 'data'), { mode: 0o700 });
  prepareCardFiles(state);
  const file = path.join(state, 'data', issuer + '.sqlite');
  const dead = await adapterHealthRow(issuer, {
    procs: { bank: { pid: 11 }, [issuer]: { pid: 72 } },
    wanted: { [issuer]: true },
    state,
    alive: () => false,
    get: async () => ({ status: 200 }),
  });
  assert.equal(healthAllOk([dead]), false);
  fs.writeFileSync(file, 'damaged', { mode: 0o600 });
  const env = cardBankEnv(bank, PUBLIC_ORIGIN, state);
  assert.equal(env.RAIL_ISSUER, undefined);
  assert.equal(env.RAIL_ISSUER_STATUS, 'unavailable');
  assert.equal(env.BANK_TEST_PARTNER, 'test');
  assert.equal(fs.readFileSync(file, 'utf8'), 'damaged');
  const status = (cardClosed) =>
    adapterHealthRow(issuer, {
      procs: { bank: { pid: 11, cardClosed } },
      wanted: { [issuer]: true },
      state,
      alive: Boolean,
    });
  assert.equal(healthAllOk([await status(false)]), false);
  assert.equal(healthAllOk([await status(true)]), true);
});

test('a stop by name keeps the bank up and a bank revived elsewhere retires the old adapter', async () => {
  assert.deepEqual(stopNames([issuer]), [issuer]);
  assert.ok(stopNames(['bank']).includes(issuer));
  const procs = { [issuer]: { pid: 72 } };
  const seen = [];
  await cmdRevive(['bank'], {
    origin: 'https://other.example.org',
    take: async () => {},
    refuse: async () => {},
    procs: () => procs,
    alive: Boolean,
    defs: () => [{ name: 'bank', rust: true, env: () => ({}) }],
    issuer: (env) =>
      syncIssuer(env, {
        rec: procs[issuer],
        stop: (name) => seen.push(name),
        start: () => assert.fail('wrong origin'),
      }),
    service: (def) => seen.push(def.name),
  });
  assert.deepEqual(seen, [issuer, 'bank']);
});
