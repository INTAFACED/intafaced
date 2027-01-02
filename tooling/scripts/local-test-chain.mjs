#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chainKeptPath, keepBudget, keepChainEvery, watchChain } from './local-test-chain-kept.mjs';
import { hasPaid, OtherTerms, paidList, sendOnce } from './local-test-chain-once.mjs';
import { CHAIN_HOST, CHAIN_PORTS, GATE_URL, TEST_CHAIN_ID, chainRecordPath } from './local-test-facts.mjs';

const HOST = CHAIN_HOST;
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const PROTOCOL_DIR = path.join(REPO, 'services', 'svc-protocol');
export { CHAIN_PORTS, GATE_URL, TEST_CHAIN_ID, chainRecordPath };
const PAYIN_PARTNER = '0x0000000000000000000000000000000000ba1d01';
const PAYIN_TOKENS = { USDC: { address: '0x000000000000000000000000000000000000d011', decimals: 6 } };
export const PAYIN_AGAIN_URL = `http://${HOST}:${CHAIN_PORTS.relay}/payin-again`;
export const PQ_RELAY_URL = `http://${HOST}:${CHAIN_PORTS.relay}/pq-relay`;
const PQ_TURN_ON_SELECTOR = '0x12dec501';
const PQ_ACCOUNT_SELECTORS = new Set(['0x08014598', '0x76776c58', '0x36ec6775', '0xed99f5dc', '0xbe0638c3', '0x88501301', '0xf885b381']);
const PQ_MADE_SELECTOR = '0x64909623';
const PQ_RELAY_MAX_CHARS = 24_000;
export const SECOND_CHAIN_ID = 31337;
const SECOND_CHAIN_PORTS = { gate: CHAIN_PORTS.secondGate, anvil: CHAIN_PORTS.secondAnvil };
export const SECOND_GATE_URL = `http://${HOST}:${SECOND_CHAIN_PORTS.gate}`;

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

function tcpReady(port, host = HOST) {
  return new Promise((resolve) => {
    const s = net.connect({ host, port });
    s.once('connect', () => {
      s.destroy();
      resolve(true);
    });
    s.once('error', () => resolve(false));
    s.setTimeout(500, () => {
      s.destroy();
      resolve(false);
    });
  });
}

function makeGate(gatePort, anvilPort, { beforeConnect } = {}) {
  const sockets = new Set();
  let server = null;
  const connectUpstream = (client) => {
    if (client.destroyed || !server) {
      client.destroy();
      return;
    }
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
    client.resume();
  };
  return {
    isOpen: () => server !== null,
    open: () =>
      new Promise((resolve, reject) => {
        if (server) return resolve();
        const next = net.createServer((client) => {
          if (!beforeConnect) {
            connectUpstream(client);
            return;
          }
          client.pause();
          sockets.add(client);
          void beforeConnect()
            .then(() => connectUpstream(client))
            .catch(() => {
              sockets.delete(client);
              client.destroy();
            });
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

const DEFAULT_CHAIN_HISTORY = 100;

export function anvilArgs(port, chainId, history = process.env.LOCAL_STACK_CHAIN_HISTORY) {
  // What it held is put back in one request, and after a day that is larger than the 2 MB it takes by itself.
  const args = [
    '--host',
    HOST,
    '--port',
    String(port),
    '--chain-id',
    String(chainId),
    '--accounts',
    '1',
    '--silent',
    '--no-request-size-limit',
  ];
  if (history === 'off') return args;
  const effective = history === undefined || history === '' ? DEFAULT_CHAIN_HISTORY : Number(history);
  if (!Number.isInteger(effective) || effective < 1)
    throw new Error(`LOCAL_STACK_CHAIN_HISTORY=${history}: a whole number of blocks, 1 or more`);
  return [...args, '--prune-history', String(effective)];
}

export async function serveChain(env = process.env, { standalone = false } = {}) {
  const bin = anvilBin(env);
  if (!bin) throw new Error('no anvil binary (set LOCAL_STACK_ANVIL_BIN or put anvil on PATH)');
  const history = env.LOCAL_STACK_CHAIN_HISTORY;
  // A chain that was never kept goes on from nothing, so a key for as long as it runs is enough.
  payKey = env.LOCAL_STACK_CHAIN_PAYS_KEY ?? (standalone && !fs.existsSync(chainKeptPath()) ? randomBytes(32).toString('hex') : undefined);
  const anvils = new Set();
  let stopping = false;

  const spawnAnvil = (port, chainId) => {
    const child = spawn(bin, anvilArgs(port, chainId, history), {
      stdio: standalone ? 'inherit' : ['ignore', 'pipe', 'pipe'],
    });
    if (!standalone) {
      child.stdout?.on('data', (chunk) => process.stdout.write(chunk));
      child.stderr?.on('data', (chunk) => process.stderr.write(chunk));
    }
    anvils.add(child);
    child.once('exit', () => anvils.delete(child));
    return child;
  };

  const primary = spawnAnvil(CHAIN_PORTS.anvil, TEST_CHAIN_ID);
  let secondAnvilReady = null;
  const ensureSecondAnvil = () => {
    if (secondAnvilReady) return secondAnvilReady;
    secondAnvilReady = (async () => {
      if (stopping) throw new Error('TEST chain is stopping');
      const secondChild = spawnAnvil(SECOND_CHAIN_PORTS.anvil, SECOND_CHAIN_ID);
      let exited = false;
      secondChild.once('exit', () => {
        exited = true;
        secondAnvilReady = null;
      });
      for (const until = Date.now() + 20_000; Date.now() < until;) {
        if (stopping || exited) throw new Error('second TEST anvil exited before listening');
        if (await tcpReady(SECOND_CHAIN_PORTS.anvil)) return;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error(`second TEST anvil did not listen on ${HOST}:${SECOND_CHAIN_PORTS.anvil} within 20 s`);
    })().catch((err) => {
      secondAnvilReady = null;
      throw err;
    });
    return secondAnvilReady;
  };

  const budget = keepBudget(chainKeptPath());
  const stopKeeping = keepChainEvery({
    ask: (method, params, timeoutMs) => anvilRpc(method, params, { timeoutMs }),
    budget,
    file: chainKeptPath(),
    seeded: () => fs.existsSync(chainRecordPath()),
  });
  // Asked directly: a journey may have shut the gate. One that stands still hears no SIGTERM, and its end is the crash the stack already goes on from.
  // On the beta this process is only docker's client: the round that follows removes the container itself (`stopLeftoverAnvils`).
  const stopWatching = watchChain({
    ask: anvilRpc,
    silentMs: budget.silentMs,
    frozen: (ms) => {
      console.error(
        `anvil runs and has not answered for ${Math.round(ms / 1000)} s; it is ended, and the next start goes on from what was kept`,
      );
      primary.kill('SIGKILL');
    },
  });

  const gate = makeGate(CHAIN_PORTS.gate, CHAIN_PORTS.anvil);
  const second = makeGate(SECOND_CHAIN_PORTS.gate, SECOND_CHAIN_PORTS.anvil, { beforeConnect: ensureSecondAnvil });

  const listenHttp = (server, port) =>
    new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, HOST, () => resolve(server));
    });

  const controlServer = http.createServer(async (req, res) => {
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
  });

  const relayServer = http.createServer((req, res) => {
    const at = new URL(req.url, `http://${HOST}`).pathname;
    void (at === '/payin-deliver'
      ? payinDeliver(req, res)
      : at === '/payin-again'
        ? payinAgain(req, res)
        : at === '/pq-relay'
          ? pqRelay(req, res)
          : notFound(res));
  });

  const closeHttp = (server) =>
    new Promise((resolve) => {
      if (!server.listening) return resolve();
      try {
        server.closeAllConnections?.();
      } catch {}
      server.close(() => resolve());
    });

  let closePromise = null;
  const close = () => {
    if (closePromise) return closePromise;
    stopping = true;
    stopKeeping();
    stopWatching();
    closePromise = (async () => {
      await Promise.all([gate.close(), second.close(), closeHttp(controlServer), closeHttp(relayServer)]);
      const running = [...anvils];
      if (!running.length) return;
      const waits = running.map(
        (child) =>
          new Promise((resolve) => {
            if (child.exitCode !== null || child.signalCode !== null) return resolve();
            child.once('exit', () => resolve());
          }),
      );
      for (const child of running) child.kill('SIGTERM');
      let killTimer;
      await Promise.race([
        Promise.all(waits),
        new Promise((resolve) => {
          killTimer = setTimeout(() => {
            for (const child of running) child.kill('SIGKILL');
            resolve();
          }, 5000);
          killTimer.unref();
        }),
      ]);
      clearTimeout(killTimer);
    })();
    return closePromise;
  };

  primary.once('exit', (code) => {
    if (stopping) return;
    console.error(`anvil exited (${code}); the TEST chain is gone`);
    void close().finally(() => {
      if (standalone) process.exit(1);
    });
  });

  try {
    await Promise.all([
      listenHttp(controlServer, CHAIN_PORTS.control),
      listenHttp(relayServer, CHAIN_PORTS.relay),
      gate.open(),
      second.open(),
    ]);
  } catch (err) {
    await close();
    throw err;
  }

  return { close };
}

function serve() {
  void serveChain(process.env, { standalone: true })
    .then(({ close }) => {
      const stop = () => void close().finally(() => process.exit(0));
      process.on('SIGTERM', stop).on('SIGINT', stop);
    })
    .catch((err) => {
      console.error(`a TEST chain gate could not open: ${err.message}`);
      process.exit(1);
    });
}

async function anvilRpc(method, params, { port = CHAIN_PORTS.anvil, timeoutMs = 10_000 } = {}) {
  const res = await fetch(`http://${HOST}:${port}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const answer = await res.json();
  if (answer.error) throw new Error(answer.error.message ?? JSON.stringify(answer.error));
  return answer.result;
}

const HEX = /^0x[0-9a-fA-F]*$/;

function notFound(res) {
  res.statusCode = 404;
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ error: 'relay.not_found' }));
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

/** This stack's key for payments with a name, and the list of them. Both belong to the stack that serves here. */
let payKey;
let list = null;
const paid = () => (list ??= paidList(path.join(path.dirname(chainKeptPath()), 'test-chain-paid.jsonl')));
const payNamed = ({ key, to, asset, amount }) =>
  sendOnce({ ask: anvilRpc, mined: sendMined, token: PAYIN_TOKENS[asset], to, units: BigInt(amount), key, house: payKey });
/** Pays each payment with a name that the chain, as it was put back, doesn't know. One round at a time. */
let round = null;
const payAgain = () =>
  (round ??= paid()
    .again({ has: ({ key, asset }) => hasPaid({ ask: anvilRpc, token: PAYIN_TOKENS[asset], key, house: payKey }), pay: payNamed })
    .finally(() => (round = null)));
async function payinAgain(req, res) {
  req.resume();
  const isAsked = req.method === 'POST';
  const said = isAsked
    ? await payAgain().catch((err) => ({ error: `payin.again_failed: ${err.message}` }))
    : { error: 'payin.not_found: POST only' };
  res.statusCode = !isAsked ? 404 : said.error || said.failed ? 502 : 200;
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify(said));
}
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
  if (call.key !== undefined)
    try {
      // The same sum always reads the same in the list, however it was written.
      paid().put({ key: call.key, to: call.to, asset: call.asset, amount: String(units) });
      return answer(200, { hash: await payNamed({ key: call.key, to: call.to, asset: call.asset, amount: String(units) }) });
    } catch (err) {
      if (err instanceof OtherTerms) return answer(409, { error: `payin.key_conflict: ${err.message}` });
      return answer(502, { error: `payin.send_failed: ${err.message}` });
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

async function cmdGate(state, network) {
  if (!['open', 'closed'].includes(state) || ![undefined, 'second'].includes(network)) throw new Error('usage: gate open|closed [second]');
  const answer = await control(`?gate=${state}${network ? `&network=${network}` : ''}`);
  console.log(JSON.stringify(answer ?? { chain: 'absent', gate: 'closed' }));
}

async function cmdFund(address, kind) {
  if (
    !/^0x[0-9a-fA-F]{40}$/.test(address ?? '') ||
    ![undefined, 'stable', 'spam', 'venue', 'plain', 'reset', 'usdc', 'positions'].includes(kind)
  )
    throw new Error('usage: fund <0x address> [stable|spam|venue|plain|reset|usdc|positions]');
  const status = await chainStatus();
  if (status.chain !== 'running') {
    console.error('local-test-chain.no_chain: this stack runs no TEST chain (no anvil binary), so nothing can be funded');
    process.exit(1);
  }
  if (status.gate !== 'open') {
    console.error('local-test-chain.gate_closed: the TEST chain gate is closed; open it before funding');
    process.exit(1);
  }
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
      'usage: local-test-chain.mjs serve | status | gate open|closed [second] | fund <address> [stable|spam|venue|plain|usdc|positions]',
    );
    process.exit(2);
  }
}
