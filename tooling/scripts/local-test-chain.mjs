#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHAIN_HOST, CHAIN_PORTS, GATE_URL, TEST_CHAIN_ID, chainRecordPath } from './local-test-facts.mjs';

const HOST = CHAIN_HOST;
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const PROTOCOL_DIR = path.join(REPO, 'services', 'svc-protocol');
export { CHAIN_PORTS, GATE_URL, TEST_CHAIN_ID, chainRecordPath };
export const RELAY_URL = `http://${HOST}:${CHAIN_PORTS.relay}/relay`;
export const NAVIGATOR_SIGNER_URL = `http://${HOST}:${CHAIN_PORTS.relay}/navigator`;
export const ACADEMY_TEST_RECEIVER = '0x7e57ac4d00000000000000000000000000000007';
export const ACADEMY_REFUND_SIGNER_URL = `http://${HOST}:${CHAIN_PORTS.relay}/academy-refund`;
const EXECUTE_WITH_SESSION_SELECTOR = '0xbd210fed';
const PAYIN_PARTNER = '0x0000000000000000000000000000000000ba1d01';
const PAYIN_TOKENS = { USDC: { address: '0x000000000000000000000000000000000000d011', decimals: 6 } };
export const PQ_RELAY_URL = `http://${HOST}:${CHAIN_PORTS.relay}/pq-relay`;
const PQ_TURN_ON_SELECTOR = '0x12dec501';
const PQ_ACCOUNT_SELECTORS = new Set(['0x08014598', '0x76776c58', '0x36ec6775', '0xed99f5dc', '0xbe0638c3', '0x88501301', '0xf885b381']);
const PQ_MADE_SELECTOR = '0x64909623';
const PQ_RELAY_MAX_CHARS = 24_000;
const RELAY_SWAP_SELECTOR = '0xff292559';
export const SECOND_CHAIN_ID = 31337;
export const SECOND_CHAIN_PORTS = { gate: CHAIN_PORTS.secondGate, anvil: CHAIN_PORTS.secondAnvil };
export const SECOND_GATE_URL = `http://${HOST}:${SECOND_CHAIN_PORTS.gate}`;

export const BRIDGE_TOKEN = '0x000000000000000000000000000000000000b41d';
const BRIDGE_ATTESTER = '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266';
const BRIDGE_CONFIRMATIONS = 3;
export const BRIDGE_ATTESTER_URL = `http://${HOST}:${CHAIN_PORTS.relay}/bridge-attestation`;
const BURNED_TOPIC = '0x4607200a6ff772a0fc9e5a46711cabae1f14a9b73205ac2fd9dba0e37a51d7e9';
const ANVIL_PORT = { [TEST_CHAIN_ID]: CHAIN_PORTS.anvil, [SECOND_CHAIN_ID]: SECOND_CHAIN_PORTS.anvil };

export async function installTestBridge({ ports = Object.values(ANVIL_PORT), waitMs = 30_000 } = {}) {
  const { deployedBytecode } = JSON.parse(fs.readFileSync(path.join(PROTOCOL_DIR, 'contracts', 'out', 'TestBridgeToken.json'), 'utf8'));
  if (!/^0x[0-9a-f]+$/i.test(deployedBytecode)) throw new Error('TestBridgeToken.json holds no runtime code');
  for (const port of ports) {
    await anvilAnswers(port, waitMs);
    const code = await anvilRpc('eth_getCode', [BRIDGE_TOKEN, 'latest'], port);
    if (code === deployedBytecode) continue;
    await anvilRpc('anvil_setCode', [BRIDGE_TOKEN, deployedBytecode], port);
  }
}

export function anvilBin(env = process.env) {
  if (env.LOCAL_STACK_ANVIL_BIN) return fs.existsSync(env.LOCAL_STACK_ANVIL_BIN) ? env.LOCAL_STACK_ANVIL_BIN : null;
  for (const dir of (env.PATH ?? '').split(path.delimiter)) {
    const candidate = path.join(dir, 'anvil');
    if (dir && fs.existsSync(candidate)) return candidate;
  }
  return null;
}

export function runSeedScript(args) {
  const tsx = path.join(PROTOCOL_DIR, 'node_modules', '.bin', 'tsx');
  const r = spawnSync(tsx, [path.join(PROTOCOL_DIR, 'scripts', 'seed-test-chain.ts'), ...args], {
    cwd: PROTOCOL_DIR,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, PROTOCOL_RPC_URL: GATE_URL, PROTOCOL_CHAIN_ID: String(TEST_CHAIN_ID) },
    encoding: 'utf8',
    timeout: 120_000,
  });
  return { status: r.status, output: `${r.stdout ?? ''}${r.stderr ?? ''}${r.error ? String(r.error) : ''}`.trim() };
}

async function control(query) {
  try {
    const res = await fetch(`http://${HOST}:${CHAIN_PORTS.control}/${query}`, { signal: AbortSignal.timeout(3000) });
    return await res.json();
  } catch {
    return null;
  }
}

export async function chainStatus() {
  const answer = await control('');
  return answer ? { chain: 'running', ...answer } : { chain: 'absent' };
}

function makeGate(gatePort, anvilPort) {
  const sockets = new Set();
  let server = null;
  return {
    isOpen: () => server !== null,
    open: () =>
      new Promise((resolve, reject) => {
        if (server) return resolve();
        const next = net.createServer((client) => {
          const upstream = net.connect(anvilPort, HOST);
          sockets.add(client).add(upstream);
          const drop = () => {
            client.destroy();
            upstream.destroy();
            sockets.delete(client);
            sockets.delete(upstream);
          };
          client.on('error', drop).on('close', drop);
          upstream.on('error', drop).on('close', drop);
          client.pipe(upstream).pipe(client);
        });
        next.once('error', reject);
        next.listen(gatePort, HOST, () => {
          server = next;
          resolve();
        });
      }),
    close: () =>
      new Promise((resolve) => {
        if (!server) return resolve();
        const closing = server;
        server = null;
        for (const s of sockets) s.destroy();
        closing.close(() => resolve());
      }),
  };
}

export function anvilArgs(port, chainId, history = process.env.LOCAL_STACK_CHAIN_HISTORY) {
  const args = ['--host', HOST, '--port', String(port), '--chain-id', String(chainId), '--accounts', '1', '--silent'];
  if (history === undefined || history === '') return args;
  const n = Number(history);
  if (!Number.isInteger(n) || n < 1) throw new Error(`LOCAL_STACK_CHAIN_HISTORY=${history}: a whole number of blocks, 1 or more`);
  return [...args, '--prune-history', String(n)];
}

function serve() {
  const bin = anvilBin();
  if (!bin) throw new Error('no anvil binary (set LOCAL_STACK_ANVIL_BIN or put anvil on PATH)');
  const anvils = [
    spawn(bin, anvilArgs(CHAIN_PORTS.anvil, TEST_CHAIN_ID), { stdio: 'inherit' }),
    spawn(bin, anvilArgs(SECOND_CHAIN_PORTS.anvil, SECOND_CHAIN_ID), { stdio: 'inherit' }),
  ];
  const gate = makeGate(CHAIN_PORTS.gate, CHAIN_PORTS.anvil);
  const second = makeGate(SECOND_CHAIN_PORTS.gate, SECOND_CHAIN_PORTS.anvil);
  http
    .createServer(async (req, res) => {
      const params = new URL(req.url, `http://${HOST}`).searchParams;
      const target = params.get('network') === 'second' ? second : gate;
      const want = params.get('gate');
      if (want === 'open') await target.open();
      if (want === 'closed') await target.close();
      res.setHeader('content-type', 'application/json');
      res.end(
        JSON.stringify({
          gate: gate.isOpen() ? 'open' : 'closed',
          chainId: TEST_CHAIN_ID,
          gateUrl: GATE_URL,
          second: { gate: second.isOpen() ? 'open' : 'closed', chainId: SECOND_CHAIN_ID, gateUrl: SECOND_GATE_URL },
        }),
      );
    })
    .listen(CHAIN_PORTS.control, HOST);
  http
    .createServer((req, res) => {
      const at = new URL(req.url, `http://${HOST}`).pathname;
      void (at === '/navigator'
        ? navigatorSign(req, res)
        : at === '/payin-deliver'
          ? payinDeliver(req, res)
          : at === '/academy-refund'
            ? academyRefund(req, res)
            : at === '/bridge-attestation'
              ? bridgeAttestation(req, res)
              : at === '/pq-relay'
                ? pqRelay(req, res)
                : relay(req, res));
    })
    .listen(CHAIN_PORTS.relay, HOST);
  Promise.all([gate.open(), second.open()]).catch((err) => {
    console.error(`a TEST chain gate could not open: ${err.message}`);
    stop(1);
  });
  let stopping = false;
  let exited = 0;
  let stopCode = 0;
  const stop = (code = 0) => {
    stopping = true;
    stopCode = typeof code === 'number' ? code : 0;
    for (const anvil of anvils) anvil.kill('SIGTERM');
    setTimeout(() => {
      for (const anvil of anvils) anvil.kill('SIGKILL');
      process.exit(stopCode);
    }, 5000).unref();
  };
  process.on('SIGTERM', stop).on('SIGINT', stop);
  for (const anvil of anvils)
    anvil.on('exit', (code) => {
      if (stopping) {
        if (++exited === anvils.length) process.exit(stopCode);
        return;
      }
      console.error(`anvil exited (${code}); the TEST chains are gone`);
      for (const other of anvils) other.kill('SIGTERM');
      process.exit(1);
    });
}

async function anvilRpc(method, params, port = CHAIN_PORTS.anvil) {
  const res = await fetch(`http://${HOST}:${port}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(10_000),
  });
  const answer = await res.json();
  if (answer.error) throw new Error(answer.error.message ?? JSON.stringify(answer.error));
  return answer.result;
}

async function anvilAnswers(port, waitMs) {
  const deadline = Date.now() + waitMs;
  for (;;) {
    try {
      await anvilRpc('eth_chainId', [], port);
      return;
    } catch (err) {
      if (!(err instanceof TypeError)) throw err;
      if (Date.now() >= deadline)
        throw new Error(
          `the TEST chain's anvil on port ${port} never answered within ${waitMs / 1000} s (${err.cause?.code ?? err.message})`,
        );
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

const HEX = /^0x[0-9a-fA-F]*$/;

async function relay(req, res) {
  const answer = (status, body) => {
    res.statusCode = status;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(body));
  };
  if (req.method !== 'POST' || new URL(req.url, `http://${HOST}`).pathname !== '/relay')
    return answer(404, { error: 'relay.not_found: POST /relay only' });
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 64_000) return answer(413, { error: 'relay.too_large' });
  }
  let call;
  try {
    call = JSON.parse(raw);
  } catch {
    return answer(400, { error: 'relay.bad_json' });
  }
  const record = fs.existsSync(chainRecordPath()) ? JSON.parse(fs.readFileSync(chainRecordPath(), 'utf8')) : null;
  if (!record?.feeRelay || !record?.feeRelayer) return answer(503, { error: 'relay.unseeded: the TEST chain has no fee relay yet' });
  if (typeof call?.to !== 'string' || call.to.toLowerCase() !== record.feeRelay.toLowerCase())
    return answer(400, { error: 'relay.wrong_target: only the seeded fee relay is called' });
  if (typeof call.data !== 'string' || !HEX.test(call.data) || !call.data.toLowerCase().startsWith(RELAY_SWAP_SELECTOR))
    return answer(400, { error: 'relay.wrong_call: only the fee relay swap() is sent' });
  for (const field of ['gas', 'maxFeePerGas', 'maxPriorityFeePerGas'])
    if (typeof call[field] !== 'string' || !HEX.test(call[field])) return answer(400, { error: `relay.bad_${field}` });
  try {
    const hash = await anvilRpc('eth_sendTransaction', [
      {
        from: record.feeRelayer,
        to: record.feeRelay,
        data: call.data,
        gas: call.gas,
        maxFeePerGas: call.maxFeePerGas,
        maxPriorityFeePerGas: call.maxPriorityFeePerGas,
      },
    ]);
    return answer(200, { hash, relayer: record.feeRelayer });
  } catch (err) {
    return answer(502, { error: `relay.send_failed: ${err.message}` });
  }
}

async function pqRelay(req, res) {
  const answer = (status, body) => {
    res.statusCode = status;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(body));
  };
  if (req.method !== 'POST') return answer(404, { error: 'pq_relay.not_found: POST /pq-relay only' });
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > PQ_RELAY_MAX_CHARS) return answer(413, { error: 'pq_relay.too_large' });
  }
  let call;
  try {
    call = JSON.parse(raw);
  } catch {
    return answer(400, { error: 'pq_relay.bad_json' });
  }
  const record = fs.existsSync(chainRecordPath()) ? JSON.parse(fs.readFileSync(chainRecordPath(), 'utf8')) : null;
  if (!record?.pqFactory || !record?.feeRelayer) return answer(503, { error: 'pq_relay.unseeded' });
  const { to, data } = call ?? {};
  if (typeof to !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(to)) return answer(400, { error: 'pq_relay.wrong_target: no address' });
  if (typeof data !== 'string' || !HEX.test(data)) return answer(400, { error: 'pq_relay.wrong_call: no call' });
  const selector = data.slice(0, 10).toLowerCase();
  if (to.toLowerCase() === record.pqFactory.toLowerCase()) {
    if (selector !== PQ_TURN_ON_SELECTOR) return answer(400, { error: 'pq_relay.wrong_call: only turnOn() is sent to the factory' });
  } else {
    if (!PQ_ACCOUNT_SELECTORS.has(selector))
      return answer(400, {
        error:
          'pq_relay.wrong_call: only approveTradingKey(), addWithdrawalAddress(), cancelWithdrawalAddress(), withdraw() and removePasskey() are sent to an account',
      });
    const made = await anvilRpc('eth_call', [
      { to: record.pqFactory, data: `${PQ_MADE_SELECTOR}${to.slice(2).toLowerCase().padStart(64, '0')}` },
      'latest',
    ]).catch(() => null);
    if (typeof made !== 'string' || BigInt(made) !== 1n)
      return answer(400, { error: 'pq_relay.wrong_target: only the seeded factory and the accounts it made are called' });
  }
  try {
    return answer(200, { hash: await anvilRpc('eth_sendTransaction', [{ from: record.feeRelayer, to, data }]) });
  } catch (err) {
    return answer(502, { error: `pq_relay.send_failed: ${err.message}` });
  }
}

function navigatorSignerAddress() {
  const file = path.join(REPO, 'tooling', 'profiles', 'test-owner-values', 'agents.json');
  return JSON.parse(fs.readFileSync(file, 'utf8')).values.AGENTS_NAVIGATOR_ONCHAIN_SIGNER.value.toLowerCase();
}

async function navigatorSign(req, res) {
  const answer = (status, body) => {
    res.statusCode = status;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(body));
  };
  if (req.method !== 'POST') return answer(404, { error: 'navigator.not_found: POST /navigator only' });
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 64_000) return answer(413, { error: 'navigator.too_large' });
  }
  let call;
  try {
    call = JSON.parse(raw);
  } catch {
    return answer(400, { error: 'navigator.bad_json' });
  }
  if (call?.chainId !== TEST_CHAIN_ID) return answer(400, { error: 'navigator.wrong_chain: the TEST chain only' });
  const signer = navigatorSignerAddress();
  if (typeof call.from !== 'string' || call.from.toLowerCase() !== signer)
    return answer(400, { error: "navigator.wrong_signer: only the Navigator's TEST session key sends" });
  if (typeof call.to !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(call.to)) return answer(400, { error: 'navigator.bad_to' });
  if (typeof call.data !== 'string' || !HEX.test(call.data) || !call.data.toLowerCase().startsWith(EXECUTE_WITH_SESSION_SELECTOR))
    return answer(400, { error: 'navigator.wrong_call: only a smart account executeWithSession is sent' });
  try {
    await anvilRpc('anvil_impersonateAccount', [signer]);
    await anvilRpc('anvil_setBalance', [signer, '0x56bc75e2d63100000']);
    const hash = await anvilRpc('eth_sendTransaction', [{ from: signer, to: call.to, data: call.data, value: '0x0' }]);
    return answer(200, { hash });
  } catch (err) {
    return answer(502, { error: `navigator.send_failed: ${err.message}` });
  }
}

const academyRefunds = new Map();

async function academyRefund(req, res) {
  const answer = (status, body) => {
    res.statusCode = status;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(body));
  };
  if (req.method !== 'POST') return answer(404, { error: 'refund.not_found: POST /academy-refund only' });
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 8_000) return answer(413, { error: 'refund.too_large' });
  }
  let call;
  try {
    call = JSON.parse(raw);
  } catch {
    return answer(400, { error: 'refund.bad_json' });
  }
  if (call?.chainId !== TEST_CHAIN_ID) return answer(400, { error: 'refund.wrong_chain: the TEST chain only' });
  if (typeof call.key !== 'string' || !/^academy:refund:[^\s]{1,190}$/.test(call.key)) return answer(400, { error: 'refund.bad_key' });
  const record = fs.existsSync(chainRecordPath()) ? JSON.parse(fs.readFileSync(chainRecordPath(), 'utf8')) : null;
  const usd = record?.tokens?.USD?.address?.toLowerCase();
  if (!usd || typeof call.token !== 'string' || call.token.toLowerCase() !== usd)
    return answer(400, { error: 'refund.wrong_token: the seeded TEST USD only' });
  if (typeof call.to !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(call.to)) return answer(400, { error: 'refund.bad_to' });
  if (typeof call.amount !== 'string' || !/^[1-9][0-9]{0,30}$/.test(call.amount)) return answer(400, { error: 'refund.bad_amount' });
  let sending = academyRefunds.get(call.key);
  if (!sending) {
    const pad = (hex) => hex.replace(/^0x/, '').toLowerCase().padStart(64, '0');
    const data = `0xa9059cbb${pad(call.to)}${pad(BigInt(call.amount).toString(16))}`;
    sending = (async () => {
      await anvilRpc('anvil_impersonateAccount', [ACADEMY_TEST_RECEIVER]);
      await anvilRpc('anvil_setBalance', [ACADEMY_TEST_RECEIVER, '0x56bc75e2d63100000']);
      return anvilRpc('eth_sendTransaction', [{ from: ACADEMY_TEST_RECEIVER, to: usd, data, value: '0x0' }]);
    })();
    academyRefunds.set(call.key, sending);
    sending.catch(() => academyRefunds.delete(call.key));
  }
  try {
    return answer(200, { hash: await sending });
  } catch (err) {
    return answer(502, { error: `refund.send_failed: ${err.message}` });
  }
}

async function sendMined(tx) {
  const hash = await anvilRpc('eth_sendTransaction', [tx]);
  for (let i = 0; i < 120; i++) {
    const receipt = await anvilRpc('eth_getTransactionReceipt', [hash]);
    if (receipt) {
      if (receipt.status !== '0x1') throw new Error(`reverted: ${hash}`);
      return hash;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`not mined within 60 s: ${hash}`);
}

function toUnits(amount, decimals) {
  const m = /^(\d{1,30})(?:\.(\d+))?$/.exec(typeof amount === 'string' ? amount : '');
  if (!m || (m[2] ?? '').length > decimals) return null;
  const units = BigInt(m[1]) * 10n ** BigInt(decimals) + BigInt((m[2] ?? '').padEnd(decimals, '0') || '0');
  return units > 0n ? units : null;
}

const word = (hex) => hex.replace(/^0x/, '').toLowerCase().padStart(64, '0');

const payinSent = new Map();
async function payinDeliver(req, res) {
  const answer = (status, body) => {
    res.statusCode = status;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(body));
  };
  if (req.method !== 'POST') return answer(404, { error: 'payin.not_found: POST /payin-deliver only' });
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 4_000) return answer(413, { error: 'payin.too_large' });
  }
  let call;
  try {
    call = JSON.parse(raw);
  } catch {
    return answer(400, { error: 'payin.bad_json' });
  }
  if (typeof call?.to !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(call.to)) return answer(400, { error: 'payin.bad_to' });
  const token = Object.hasOwn(PAYIN_TOKENS, call.asset) ? PAYIN_TOKENS[call.asset] : null;
  if (!token) return answer(400, { error: `payin.wrong_asset: only ${Object.keys(PAYIN_TOKENS).join(', ')} is delivered` });
  const units = toUnits(call.amount, token.decimals);
  if (units === null) return answer(400, { error: 'payin.bad_amount' });
  if (call.key !== undefined && (typeof call.key !== 'string' || call.key.length < 8 || call.key.length > 160)) {
    return answer(400, { error: 'payin.bad_key' });
  }
  if (call.key !== undefined) {
    const terms = `${call.to.toLowerCase()}|${call.asset}|${units}`;
    const prior = payinSent.get(call.key);
    if (prior && prior.terms !== terms) return answer(409, { error: 'payin.key_conflict: this key was sent with other terms' });
    const sending = prior ?? { terms, hash: send(token, call.to, units) };
    if (!prior) payinSent.set(call.key, sending);
    try {
      return answer(200, { hash: await sending.hash });
    } catch (err) {
      if (payinSent.get(call.key) === sending) payinSent.delete(call.key);
      return answer(502, { error: `payin.send_failed: ${err.message}` });
    }
  }
  try {
    return answer(200, { hash: await send(token, call.to, units) });
  } catch (err) {
    return answer(502, { error: `payin.send_failed: ${err.message}` });
  }
}

async function send(token, to, units) {
  await anvilRpc('anvil_impersonateAccount', [PAYIN_PARTNER]);
  await anvilRpc('anvil_setBalance', [PAYIN_PARTNER, '0x56bc75e2d63100000']);
  await sendMined({
    from: PAYIN_PARTNER,
    to: token.address,
    data: `0x40c10f19${word(PAYIN_PARTNER)}${word(units.toString(16))}`,
    value: '0x0',
  });
  return await sendMined({
    from: PAYIN_PARTNER,
    to: token.address,
    data: `0xa9059cbb${word(to)}${word(units.toString(16))}`,
    value: '0x0',
  });
}

async function bridgeAttestation(req, res) {
  const answer = (status, body) => {
    res.statusCode = status;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(body));
  };
  const params = new URL(req.url, `http://${HOST}`).searchParams;
  const sourceChainId = Number(params.get('chainId'));
  const tx = params.get('tx') ?? '';
  const sourcePort = ANVIL_PORT[sourceChainId];
  if (req.method !== 'GET' || !sourcePort) return answer(404, { error: 'attestation.not_found: GET with a TEST chain id' });
  if (!/^0x[0-9a-fA-F]{64}$/.test(tx)) return answer(400, { error: 'attestation.bad_tx' });
  try {
    const receipt = await anvilRpc('eth_getTransactionReceipt', [tx], sourcePort);
    if (!receipt) return answer(200, { status: 'pending' });
    if (receipt.status !== '0x1') return answer(422, { error: 'attestation.reverted: the burn reverted' });
    const log = receipt.logs.find((l) => l.address.toLowerCase() === BRIDGE_TOKEN && l.topics[0] === BURNED_TOPIC);
    if (!log) return answer(422, { error: 'attestation.not_a_burn: the transaction burned no TEST bridge token' });
    const head = BigInt(await anvilRpc('eth_blockNumber', [], sourcePort));
    if (head - BigInt(receipt.blockNumber) < BigInt(BRIDGE_CONFIRMATIONS)) return answer(200, { status: 'pending' });
    const data = log.data.slice(2);
    const destinationChainId = Number(BigInt(`0x${data.slice(0, 64)}`));
    const recipient = `0x${data.slice(64 + 24, 128)}`;
    const amount = BigInt(`0x${data.slice(128, 192)}`);
    const destPort = ANVIL_PORT[destinationChainId];
    if (!destPort) return answer(422, { error: 'attestation.unknown_destination: the burn names no TEST chain' });
    const intentId = log.topics[1];
    const digest = await anvilRpc(
      'eth_call',
      [
        {
          to: BRIDGE_TOKEN,
          data: `0x1438de04${word(intentId)}${word(sourceChainId.toString(16))}${word(recipient)}${word(amount.toString(16))}`,
        },
        'latest',
      ],
      destPort,
    );
    const attestation = await anvilRpc('personal_sign', [digest, BRIDGE_ATTESTER], destPort);
    return answer(200, {
      status: 'ready',
      intentId,
      sourceChainId,
      destinationChainId,
      recipient,
      amount: amount.toString(),
      attestation,
    });
  } catch (err) {
    return answer(502, { error: `attestation.failed: ${err.message}` });
  }
}

async function fundBridge(address) {
  await installTestBridge();
  for (const port of Object.values(ANVIL_PORT)) await anvilRpc('anvil_setBalance', [address, '0x56bc75e2d63100000'], port);
  await sendMined({
    from: BRIDGE_ATTESTER,
    to: BRIDGE_TOKEN,
    data: `0x867904b4${word(address)}${word((100_000_000).toString(16))}`,
    value: '0x0',
  });
  console.log(
    `bridge funding for ${address}: TEST ETH on chains ${Object.keys(ANVIL_PORT).join(' and ')}, 100 TEST USDC on ${TEST_CHAIN_ID}`,
  );
}

async function cmdGate(state, network) {
  if (!['open', 'closed'].includes(state) || ![undefined, 'second'].includes(network)) throw new Error('usage: gate open|closed [second]');
  const answer = await control(`?gate=${state}${network ? `&network=${network}` : ''}`);
  console.log(JSON.stringify(answer ?? { chain: 'absent', gate: 'closed' }));
}

async function cmdFund(address, kind) {
  if (
    !/^0x[0-9a-fA-F]{40}$/.test(address ?? '') ||
    ![undefined, 'stable', 'spam', 'venue', 'plain', 'reset', 'usdc', 'positions', 'bridge'].includes(kind)
  )
    throw new Error('usage: fund <0x address> [stable|spam|venue|plain|reset|usdc|positions|bridge]');
  const status = await chainStatus();
  if (status.chain !== 'running') {
    console.error('local-test-chain.no_chain: this stack runs no TEST chain (no anvil binary), so nothing can be funded');
    process.exit(1);
  }
  if (status.gate !== 'open') {
    console.error('local-test-chain.gate_closed: the TEST chain gate is closed; open it before funding');
    process.exit(1);
  }
  if (kind === 'bridge') return fundBridge(address);
  const r = runSeedScript(['fund', address, ...(kind ? [kind] : []), ...(kind === 'positions' ? [chainRecordPath()] : [])]);
  console.log(r.output);
  if (r.status !== 0) process.exit(1);
}

const runningAsCli = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (runningAsCli) {
  const [command, arg, extra] = process.argv.slice(2);
  if (command === 'serve') serve();
  else if (command === 'status') console.log(JSON.stringify(await chainStatus()));
  else if (command === 'gate') await cmdGate(arg, extra);
  else if (command === 'fund') await cmdFund(arg, extra);
  else {
    console.error(
      'usage: local-test-chain.mjs serve | status | gate open|closed [second] | fund <address> [stable|spam|venue|plain|usdc|positions|bridge]',
    );
    process.exit(2);
  }
}
