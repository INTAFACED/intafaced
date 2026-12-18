import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PASS_CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), 'beta-invited.mjs');
const TOKEN = 'amy-0a1b2c3d4e';
const USER = '11111111-1111-4111-8111-111111111111';
const SESSION = '22222222-2222-4222-8222-222222222222';
const WALLET = '0x00000000000000000000000000000000000a11ce';
const FUNDER = '0x00000000000000000000000000000000000f00d5';

const GATES = `
import path from 'node:path';
const dir = process.env.FAKE_DIR;
export const PERSON_TEST_PARTNER_SCOPES = ['bank:read', 'bank:write'];
export const PERSON_PROTOCOL_READ_SCOPES = ['protocol:read'];
export const gatePaths = () => ({ secrets: path.join(dir, 'secrets.json') });
export const listAccountsAndTiers = () => ({
  users: [{ id: '${USER}', email: '${TOKEN}@local-test.invalid' }],
  approved: new Map([['${USER}', new Set(['basic', 'full'])]]),
  pending: [],
});
export const liveSessions = (_s, ids) => new Map(ids.filter((id) => id === '${USER}').map((id) => [id, '${SESSION}']));
export const personToken = async () => 'person-token';
export const refusalText = () => '';
export const approvePending = async () => [];
export const makeContext = async () => ({
  url: () => 'http://127.0.0.1:9',
  secrets: { internal: 'test', jwt: 'test' },
  contracts: { serviceAuthHeadersForBody: () => ({}) },
  edge: {
    mutate: async () => ({ status: 200, json: { result: { data: {} } } }),
    query: async () => ({ status: 200, json: { result: { data: {} } } }),
    record: async (record) =>
      /embedded/i.test(record.name)
        ? { status: 200, data: { wallet: { address: '${WALLET}' } } }
        : { status: 200, data: { connections: [] } },
  },
});
`;

const RECORDS = `
export const PROTOCOL_EMBEDDED_WALLET_STATUS = { name: 'protocol.embeddedWallet.status', transport: 'trpc', kind: 'query', module: 'protocol', path: 'embeddedWallet.status' };
export const PROTOCOL_VENUE_WALLET_STATUS = { name: 'protocol.venueWallet.status', transport: 'trpc', kind: 'query', module: 'protocol', path: 'venueWallet.status' };
`;

const GH = `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const dir = process.env.FAKE_DIR;
const args = process.argv.slice(2);
fs.appendFileSync(path.join(dir, 'gh.log'), JSON.stringify(args) + '\\n');
const chainFile = path.join(dir, 'chain.json');
const chain = JSON.parse(fs.readFileSync(chainFile, 'utf8'));
if (args[0] === 'workflow' && args[1] === 'run') {
  const input = (k) => args.find((a) => a.startsWith(k + '='))?.slice(k.length + 1);
  const to = input('to').toLowerCase();
  const before = BigInt(chain[to] ?? '0');
  chain[to] = String(before + BigInt(input('amount')));
  chain[${JSON.stringify(FUNDER)}] = String(BigInt(chain[${JSON.stringify(FUNDER)}]) - BigInt(input('amount')));
  fs.writeFileSync(chainFile, JSON.stringify(chain));
  console.log('https://github.com/INTAFACED/intafaced/actions/runs/4242');
} else if (args[0] === 'run' && args[1] === 'list') {
  console.log(JSON.stringify([{ databaseId: 4241 }]));
} else if (args[0] === 'run' && args[1] === 'view' && args.includes('--log')) {
  console.log('send\\tUSDC ${FUNDER} -> ${WALLET}\\nspotSend (nonce 1): ok');
} else if (args[0] === 'run' && args[1] === 'view') {
  console.log(JSON.stringify({ status: 'completed', conclusion: 'success' }));
} else {
  process.exit(1);
}
`;

const TESTNET = `
import fs from 'node:fs';
import path from 'node:path';
const real = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  if (String(url).startsWith('https://api.hyperliquid-testnet.xyz/')) {
    const body = JSON.parse(init.body);
    const chain = JSON.parse(fs.readFileSync(path.join(process.env.FAKE_DIR, 'chain.json'), 'utf8'));
    const total = chain[String(body.user).toLowerCase()] ?? '0';
    if (body.type === 'clearinghouseState') return json({ marginSummary: { accountValue: '0' } });
    if (body.type === 'spotClearinghouseState') return json({ balances: [{ coin: 'USDC', total, hold: '0' }] });
    return new Response('{}', { status: 400 });
  }
  if (String(url).startsWith('http://127.0.0.1:9/')) return json({});
  return real(url, init);
};
`;

function fakeBox() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-invited-wallet-'));
  const write = (rel, text, mode = 0o644) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text, { mode });
  };
  write('checkout/package.json', '{"type":"module"}\n');
  write('checkout/tooling/scripts/local-test-gates.mjs', GATES);
  write('checkout/tooling/scripts/local-test-state.mjs', 'export const stackCustodyOff = () => true;\n');
  write('checkout/tooling/scripts/local-test-stack.mjs', 'process.exit(0);\n');
  write('checkout/packages/contracts/dist/protocol-wallet-procedures.js', RECORDS);
  write('bin/gh', GH, 0o755);
  write('testnet.mjs', TESTNET);
  write('secrets.json', '{"jwt":"test"}\n');
  write('chain.json', JSON.stringify({ [FUNDER]: '1000' }));
  write('gh.log', '');
  write('root/invited.json', JSON.stringify({ tokens: { [TOKEN]: new Date().toISOString() } }));
  return dir;
}

function invitedPass(dir) {
  const r = spawnSync(process.execPath, [PASS_CLI, 'pass', '--root', path.join(dir, 'root'), '--checkout', path.join(dir, 'checkout')], {
    encoding: 'utf8',
    timeout: 60_000,
    env: {
      ...process.env,
      FAKE_DIR: dir,
      PATH: `${path.join(dir, 'bin')}${path.delimiter}${process.env.PATH}`,
      NODE_OPTIONS: `--import ${pathToFileURL(path.join(dir, 'testnet.mjs')).href}`,
    },
  });
  assert.equal(r.status, 0, `beta-invited.mjs pass exited ${r.status}: ${r.stderr}`);
  return r.stdout;
}

test('an invited Full tester who made their wallet holds 25 TEST USDC on the test network after the invited passes, sent once', () => {
  const dir = fakeBox();
  try {
    for (let i = 0; i < 3; i++) invitedPass(dir);
    const chain = JSON.parse(fs.readFileSync(path.join(dir, 'chain.json'), 'utf8'));
    assert.equal(chain[WALLET] ?? '0', '25', "the tester's wallet holds no test-network USDC after three invited passes");
    const sends = fs
      .readFileSync(path.join(dir, 'gh.log'), 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l))
      .filter((a) => a[0] === 'workflow' && a[1] === 'run');
    assert.equal(sends.length, 1, 'one send, not one per pass');
    assert.ok(sends[0].includes('hl-testnet-send.yml'));
    assert.ok(sends[0].includes(`to=${WALLET}`) && sends[0].includes('amount=25'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
