// Who is outside on the whole day: the practice exchange, the chain that pays what people take out, and the market, which replays the prices of a
// real crash second by second and goes on whatever happens to us. The day reads and moves all of it at one address, 7571, which only this machine reaches.
import http from 'node:http';
import net from 'node:net';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { TEST_CHAIN_ID } from '../scripts/local-test-chain.mjs';
import { stackUrl } from '../scripts/local-test-facts.mjs';
import { serveTestVenue } from '../scripts/local-test-venue.mjs';

const ROOT = new URL('../../', import.meta.url);
const { createPublicClient, createWalletClient, http: node } = createRequire(new URL('packages/venue-practice/package.json', ROOT))('viem');
const LOOPBACK = '127.0.0.1';
const [EXCHANGE, CHAIN, DESK] = [7560, 8545, 4030].map((port) => `http://${LOOPBACK}:${port}`);
const USDC = '0x000000000000000000000000000000000000d011';
const pause = (ms) => new Promise((done) => setTimeout(done, ms));

/** The exchange takes a chain on its own machine only, and this one stands beside it. */
async function dollarsOnTheChain() {
  net
    .createServer((here) => {
      const there = net.connect(8545, 'chain');
      for (const [from, to] of [
        [here, there],
        [there, here],
      ])
        from.on('error', () => to.destroy()).on('close', () => to.destroy());
      here.pipe(there).pipe(here);
    })
    .listen(8545, LOOPBACK);
  const client = createPublicClient({ transport: node(CHAIN) });
  for (let tries = 0; ; tries += 1)
    try {
      await client.getChainId();
      break;
    } catch (err) {
      if (tries > 100) throw err;
      await pause(500);
    }
  const [account] = await client.request({ method: 'eth_accounts' });
  const { abi, bytecode } = JSON.parse(readFileSync(new URL('services/svc-protocol/contracts/out/TestToken.json', ROOT), 'utf8'));
  const wallet = createWalletClient({ transport: node(CHAIN), account });
  const hash = await wallet.deployContract({ chain: null, abi, bytecode, args: ['TEST USD Coin', 'USDC', 6] });
  const { contractAddress: address } = await client.waitForTransactionReceipt({ hash, pollingInterval: 100 });
  await client.request({ method: 'anvil_setCode', params: [USDC, await client.getCode({ address })] });
  // The exchange asks whether a wallet is one of a partner of ours, to give it coins for the network's fee. None here is.
  http
    .createServer((_req, res) => res.writeHead(200, { 'content-type': 'application/json' }).end('{"label":"TEST","known":false}'))
    .listen(Number(new URL(stackUrl('test-wallet-provider')).port), LOOPBACK);
}

/** `{ 'BTC-PERP': [price of each second], … }` and the second of that day it begins with. */
function crash() {
  const seconds = {};
  let begins = null;
  for (const line of readFileSync(new URL('crash-2025-10-10.txt', import.meta.url), 'utf8').split('\n')) {
    const [, h, m, coin, prices] = /^(\d\d):(\d\d) (\w+) (.+)$/.exec(line) ?? [];
    if (!h) continue;
    begins ??= (Number(h) * 60 + Number(m)) * 60;
    (seconds[`${coin}-PERP`] ??= []).push(...prices.split(' ').map(Number));
  }
  return { seconds, begins };
}
const clock = (second) => [second / 3600, (second / 60) % 60, second % 60].map((n) => String(Math.floor(n)).padStart(2, '0')).join(':');

function market() {
  const { seconds, begins } = crash();
  const long = Math.min(...Object.values(seconds).map((all) => all.length));
  const moved = [];
  let at = null;
  const post = async (path, body) => {
    const res = await fetch(`${EXCHANGE}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`${path} ${JSON.stringify(body)}: ${res.status}`);
  };
  const set = async (second) => {
    for (const [symbol, prices] of Object.entries(seconds)) {
      // As the exchange says a price: five figures.
      const price = Number(prices[second].toPrecision(5));
      if (moved.findLast((one) => one.symbol === symbol)?.price === price) continue;
      const from = Date.now();
      await post('/test/set-mark', { symbol, price: String(price) });
      moved.push({ symbol, price, from, at: Date.now(), clock: clock(begins + second) });
    }
  };
  return {
    /** From that second of the real day on, in real time. At the end the price stays where it is. */
    async play({ from }) {
      const [h, m, s] = from.split(':').map(Number);
      const first = (h * 60 + m) * 60 + s - begins;
      if (!(first >= 0 && first < long) || at !== null) return { ok: false };
      const began = Date.now();
      at = first;
      await set(first);
      void (async () => {
        // No second is left out when one comes late, or the worst one could be missing.
        for (let second = first + 1; second < long; second += 1) {
          await pause(began + (second - first) * 1_000 - Date.now());
          await set(second).catch((err) => console.log(`market: ${err.message}`));
          at = second;
        }
      })();
      return { ok: true };
    },
    now: () => ({ clock: at === null ? null : clock(begins + at), over: at === long - 1, last: clock(begins + long - 1) }),
    moved: ({ since = 0 }) => moved.slice(since),
  };
}

export async function outside() {
  await dollarsOnTheChain();
  const { venue } = await serveTestVenue({
    host: LOOPBACK,
    port: 7560,
    appEnv: process.env.APP_ENV,
    chainId: TEST_CHAIN_ID,
    kind: 'practice-test',
    practiceFile: '/tmp/practice-accounts.sqlite',
    rpcUrl: CHAIN,
    depositToken: USDC,
  });
  /**
   * Under this name orders over time are taken only while the exchange calls itself practice, and our books leave practice money out. So it is one
   * until the machine is lost. The machine that comes back meets one that pays, and has to book our fee for the whole day, as from the real one.
   */
  const prices = { ...market(), pays: () => ({ ok: !(venue.venue.practice = false) }) };
  const to = { exchange: EXCHANGE, chain: CHAIN, desk: DESK };
  http
    .createServer(async (req, res) => {
      const answer = (status, text) => res.writeHead(status, { 'content-type': 'application/json' }).end(text);
      try {
        const [, who, rest] = /^\/(\w+)(\/.*)$/.exec(req.url) ?? [];
        const body = Buffer.concat(await Array.fromAsync(req)).toString();
        if (who === 'market' && ['play', 'now', 'moved', 'pays'].includes(rest.slice(1)))
          return answer(200, JSON.stringify(await prices[rest.slice(1)](body ? JSON.parse(body) : {})));
        if (!Object.hasOwn(to, who ?? '')) return answer(404, '{}');
        const key = req.headers['x-partner-desk-key'];
        const there = await fetch(`${to[who]}${rest}`, {
          method: req.method,
          headers: { 'content-type': 'application/json', ...(key ? { 'x-partner-desk-key': key } : {}) },
          ...(body ? { body } : {}),
        });
        return answer(there.status, await there.text());
      } catch (err) {
        return answer(502, JSON.stringify({ error: String(err.cause?.code ?? err.message) }));
      }
    })
    .listen(7571, '0.0.0.0');
}
