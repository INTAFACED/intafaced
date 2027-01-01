import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PUBLIC_ORIGIN } from '../beta/beta-front.mjs';
import {
  cmdRevive,
  localTestServiceEnvs,
  adapterHealthRow,
  cardBankEnv,
  healthAllOk,
  transferBankEnv,
  syncTransfers,
  stopNames,
} from './local-test-stack.mjs';
import { STACK_PORTS as PORTS, slotPorts, WALK_ORIGIN } from './local-test-facts.mjs';

const name = 'test-transfer-bank';
const local = {
  APP_ENV: 'dev',
  NODE_ENV: 'development',
  BANK_TEST_PARTNER: 'test',
  BANK_CARD_ISSUER: 'card-sim',
  HTTP_PORT: String(PORTS.bank),
  HTTP_HOST: '127.0.0.1',
};
const bank = { ...local, BANK_TEST_PARTNER_WRITES: 'tools' };
test('the stack supplies its own test transfer bank independently of cards and weekly pay', () => {
  const url = 'http://127.0.0.1:' + PORTS[name];
  assert.equal(transferBankEnv(local, null, null).RAIL_BANK_URL, url);
  assert.equal(localTestServiceEnvs().find((e) => e.name === 'bank').env.RAIL_BANK_URL, url);
  const env = transferBankEnv({ ...bank, BANK_CARD_ISSUER: 'other', OTHER_FEATURE_SETTING: 'on' }, PUBLIC_ORIGIN, null);
  assert.equal(env.RAIL_BANK_URL, url);
  assert.equal(env.BANK_TEST_PARTNER_WRITES, 'tools');
  assert.equal(env.BANK_WEEKLY_PAYDAY, undefined);
  for (let n = 0; n < 16; n++) {
    const ports = slotPorts(n).stack;
    assert.equal(ports[name], ports.bank + 18);
    assert.equal(new Set(Object.values(ports)).size, Object.keys(ports).length);
  }
  assert.equal(transferBankEnv(bank, WALK_ORIGIN, null).RAIL_BANK_URL, url);
  const near = [WALK_ORIGIN + '.example.org', WALK_ORIGIN + '/', WALK_ORIGIN.replace('https', 'http'), 'https://local-test.invalid', ''];
  for (const origin of ['https://example.org', PUBLIC_ORIGIN + '.example.org', ...near])
    assert.equal(transferBankEnv(bank, origin, null).RAIL_BANK, undefined);
  for (const [key, value] of Object.entries({
    APP_ENV: 'production',
    NODE_ENV: 'production',
    HTTP_HOST: 'example.org',
    HTTP_PORT: '1',
    BANK_TEST_PARTNER: 'other',
    BANK_TEST_PARTNER_WRITES: 'people',
    LOCAL_STACK_PUBLIC_ORIGIN: PUBLIC_ORIGIN,
    RAIL_BANK_URL: 'http://127.0.0.1:1234',
    RAIL_BANK_SECRET_FILE: '/tmp/another-file',
    RAIL_BANK: 'other',
  })) {
    const closed = transferBankEnv({ ...bank, [key]: value }, PUBLIC_ORIGIN, null);
    assert.equal(closed.RAIL_BANK_STATUS, 'unavailable', key);
    for (const k of ['RAIL_BANK', 'RAIL_BANK_URL', 'RAIL_BANK_SECRET_FILE']) assert.equal(closed[k], undefined);
  }
});
test('the issuer and transfer bank come back before the service, once each', async () => {
  const order = [],
    procs = {};
  const up = (part) => {
    procs[part] = {};
    order.push(part);
  };
  const run = () =>
    cmdRevive(['bank', name], {
      take: async () => {},
      refuse: async () => {},
      procs: () => procs,
      alive: Boolean,
      defs: () => [{ name: 'bank', rust: true, env: () => transferBankEnv(bank, PUBLIC_ORIGIN, null) }],
      issuer: () => up('test-card-issuer'),
      transfers: () => up(name),
      service: (d) => up(d.name),
    });
  await run();
  await run();
  assert.deepEqual(order, ['test-card-issuer', name, 'bank']);
});
for (const warm of [false, true])
  for (const fault of ['file', 'setting', 'journal', 'storage']) {
    test('a wrong transfer ' + fault + ' closes only bank pay on a ' + (warm ? 'running' : 'fresh') + ' stack', async (t) => {
      const state = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'transfer-')));
      t.after(() => fs.rmSync(state, { recursive: true, force: true }));
      const data = path.join(state, 'data');
      fs.mkdirSync(data, { mode: 0o700 });
      const file = path.join(data, name + '.signing'),
        journal = path.join(data, name + '.sqlite-wal');
      const procs = {};
      const run = async (settings) => {
        const env = transferBankEnv(cardBankEnv(settings, PUBLIC_ORIGIN, state), PUBLIC_ORIGIN, state);
        await syncTransfers(env, {
          rec: procs[name],
          start: () => {
            procs[name] = { pid: 12 };
          },
          stop: (n) => {
            delete procs[n];
          },
        });
        procs.bank = { pid: 23, transfersClosed: env.RAIL_BANK_STATUS === 'unavailable' };
        return env;
      };
      if (warm) assert.equal((await run(bank)).RAIL_BANK, 'stand-in');
      if (fault === 'file') {
        if (!warm) transferBankEnv(bank, PUBLIC_ORIGIN, state);
        fs.chmodSync(file, 0o644);
      }
      const db = path.join(data, name + '.sqlite');
      if (fault === 'storage') {
        if (!warm) transferBankEnv(bank, PUBLIC_ORIGIN, state);
        fs.writeFileSync(db, 'damaged', { mode: 0o600 });
      }
      if (fault === 'journal') fs.symlinkSync(path.join(state, 'elsewhere'), journal);
      const closed = await run(fault === 'setting' ? { ...bank, RAIL_BANK_URL: 'https://example.org' } : bank);
      assert.equal(closed.RAIL_BANK_STATUS, 'unavailable');
      assert.equal(closed.RAIL_ISSUER, 'stand-in');
      assert.equal(closed.BANK_TEST_PARTNER_WRITES, 'tools');
      assert.equal(procs[name], undefined);
      const row = await adapterHealthRow(name, { procs, wanted: { [name]: true }, state });
      assert.match(row[3], /transfers closed/);
      assert.equal(healthAllOk([row]), true);
      if (fault === 'file') fs.chmodSync(file, 0o600);
      if (fault === 'storage') {
        assert.equal(fs.readFileSync(db, 'utf8'), 'damaged');
        const stillOpen = await adapterHealthRow(name, { procs: { bank: { pid: 23 } }, wanted: { [name]: true }, state, alive: Boolean });
        assert.equal(healthAllOk([stillOpen]), false);
        fs.unlinkSync(db);
      }
      if (fault === 'journal') fs.unlinkSync(journal);
      assert.equal((await run(bank)).RAIL_BANK, 'stand-in');
      assert.ok(procs[name]);
    });
  }

test('a running transfer bank and the bank service close and come back together when the book changes permissions', async (t) => {
  const state = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'transfer-')));
  t.after(() => fs.rmSync(state, { recursive: true, force: true }));
  fs.mkdirSync(path.join(state, 'data'), { mode: 0o700 });
  const env = () => transferBankEnv(cardBankEnv(bank, PUBLIC_ORIGIN, state), PUBLIC_ORIGIN, state);
  assert.equal(env().RAIL_BANK, 'stand-in');
  const pathToBook = path.join(state, 'data', name + '.sqlite');
  fs.writeFileSync(pathToBook, '', { mode: 0o600 });
  fs.chmodSync(pathToBook, 0o640);
  const procs = { [name]: { pid: 12 }, 'test-card-issuer': { pid: 13 }, bank: { pid: 23 } };
  const steps = [];
  const run = () =>
    cmdRevive([name], {
      take: async () => {},
      refuse: async () => {},
      procs: () => procs,
      alive: Boolean,
      defs: () => [{ name: 'bank', rust: true, env }],
      issuer: () => assert.fail('card issuer already running'),
      transfers: (settings) =>
        syncTransfers(settings, {
          rec: procs[name],
          stop: () => {
            delete procs[name];
            steps.push('closed');
          },
          start: () => {
            procs[name] = { pid: 14 };
            steps.push('ready');
          },
        }),
      service: (def) => {
        const settings = def.env();
        assert.equal(settings.RAIL_ISSUER, 'stand-in');
        const transfersClosed = settings.RAIL_BANK_STATUS === 'unavailable';
        procs.bank = { pid: 24, transfersClosed };
        steps.push(transfersClosed ? 'bank without transfers' : 'bank with transfers');
      },
    });
  const row = await adapterHealthRow(name, { procs, wanted: { [name]: true }, state, alive: Boolean });
  assert.equal(row[2], 12);
  assert.match(row[3], /still running/);
  assert.equal(healthAllOk([row]), false);
  await run();
  assert.deepEqual(steps, ['closed', 'bank without transfers']);
  fs.chmodSync(pathToBook, 0o600);
  await run();
  await run();
  assert.deepEqual(steps, ['closed', 'bank without transfers', 'ready', 'bank with transfers']);
});

test('Compose keeps host transfer settings out of its bank', () => {
  const settings = localTestServiceEnvs(undefined, { compose: true }).find((e) => e.name === 'bank').env;
  for (const key of ['RAIL_BANK', 'RAIL_BANK_URL', 'RAIL_BANK_SECRET_FILE', 'RAIL_BANK_STATUS'])
    assert.equal(settings[key], undefined, key);
});

test('an ended transfer bank is down until closed at the service, and retires on a different origin', async (t) => {
  const state = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'transfer-')));
  t.after(() => fs.rmSync(state, { recursive: true, force: true }));
  fs.mkdirSync(path.join(state, 'data'), { mode: 0o700 });
  assert.equal(transferBankEnv(bank, PUBLIC_ORIGIN, state).RAIL_BANK, 'stand-in');
  const procs = { [name]: { pid: 72 } };
  const row = await adapterHealthRow(name, {
    procs: { ...procs, bank: { pid: 23 } },
    wanted: { [name]: true },
    state,
    alive: () => false,
    get: async () => ({ status: 200 }),
  });
  assert.equal(healthAllOk([row]), false);
  assert.deepEqual(stopNames([name]), [name]);
  assert.ok(stopNames(['bank']).includes(name));
  const seen = [];
  await cmdRevive(['bank'], {
    origin: 'https://other.example.org',
    take: async () => {},
    refuse: async () => {},
    procs: () => procs,
    alive: Boolean,
    defs: () => [{ name: 'bank', rust: true, env: () => ({}) }],
    transfers: (env) => syncTransfers(env, { rec: procs[name], stop: (n) => seen.push(n), start: () => assert.fail('wrong origin') }),
    service: (def) => seen.push(def.name),
  });
  assert.deepEqual(seen, [name, 'bank']);
});
