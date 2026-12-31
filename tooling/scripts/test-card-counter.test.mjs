import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PUBLIC_ORIGIN } from '../beta/beta-front.mjs';
import { cmdRevive, localTestServiceEnvs, prepareCardFiles, testCardBank } from './local-test-stack.mjs';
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
  assert.match(body('cmdStart'), /startAdapter\(issuerPart\(\)/);
});
