/**
 * Everything outside the machine, played on the machine itself with TEST money: the exchange (packages/pretend-venue), Circle's fee page and
 * the two networks money comes from and goes to. It answers under the public names, which lead here through /etc/hosts, so that the image under
 * test stays exactly as it was built. Nothing in here ever asks anybody outside.
 */
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const REPO = process.env.REPO ?? '/app';
const TLS = process.env.TLS_DIR ?? '/tls';
const load = (at) => import(pathToFileURL(path.join(REPO, at)).href);
const need = createRequire(path.join(REPO, 'packages/venue-hyperliquid/package.json'));
const viem = await import(pathToFileURL(need.resolve('viem')).href);
const { PretendVenue } = await load('packages/pretend-venue/dist/index.js');
const { HL_MAINNET } = await load('packages/venue-hyperliquid/dist/real-network.js');
const { USER_SIGNED_TYPES } = await load('packages/venue-hyperliquid/dist/signing.js');
const C = HL_MAINNET.circle;
const ARB = C.chains[0];
const low = (s) => String(s).toLowerCase();
const word = (v) => BigInt(v).toString(16).padStart(64, '0');
const addr = (a) => low(a).slice(2).padStart(64, '0');

const venue = new PretendVenue({ mix: 'calm', seed: 1 });
const inner = new URL(await venue.listen(0));

/** What really went out, as it arrived here. */
let acted = [];
let tamper = null;
let deaf = null;
/** The next order that only closes waits here until the walk lets it go: so the trade stands open for as long as the walk looks. */
let hold = false;
/** How far the exchange's clock is from this computer's. */
let clock = 0;
/** From the next order that buys on, the exchange takes what it gets and nobody hears a word of it, until the walk lets it speak. */
let mute = null;
/** What every price is taken times, the moment something was bought. */
let moves = null;
const times = (coin, by) => venue.marks({ [coin]: String(Math.round(Number(venue.ask({ type: 'allMids' })[coin]) * by)) });
const heldBack = [];

// ---- the two networks ----
const MESSAGE = '0xff48c13eda96b1cceacc6b9edeedc9e9db9d6226afbc30146b720c19d3addb1c';
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const held = new Map();
const used = new Set();
const receipts = new Map();
const logs = [];
const T0 = Date.now() - 400_000_000;
const BLOCK_MS = 250;
const head = () => Math.floor((Date.now() - T0) / BLOCK_MS);
const hex = (n) => `0x${n.toString(16)}`;
let txs = 0;
const txHash = () => viem.keccak256(viem.toHex(`TEST transaction ${Date.now()} ${(txs += 1)}`));
const EXT = viem.parseAbi([
  'struct Permission { uint256 amount; uint256 authValidAfter; uint256 authValidBefore; bytes32 authNonce; uint8 v; bytes32 r; bytes32 s; }',
  'struct Burn { uint256 amount; uint32 destinationDomain; bytes32 mintRecipient; bytes32 destinationCaller; uint256 maxFee; uint32 minFinalityThreshold; bytes hookData; }',
  'function batchDepositForBurnWithAuth(Permission permission, Burn burn)',
]);
const receipt = (ok, rows = [], hash = txHash()) => {
  const blockNumber = hex(head());
  const all = rows.map((r, i) => ({
    ...r,
    transactionHash: hash,
    blockNumber,
    blockHash: txHash(),
    logIndex: hex(i),
    transactionIndex: '0x0',
    removed: false,
    blockTimestamp: hex(Math.floor(Date.now() / 1000)),
  }));
  logs.push(...all);
  receipts.set(hash, {
    transactionHash: hash,
    blockNumber,
    blockHash: txHash(),
    status: ok ? '0x1' : '0x0',
    logs: all,
    from: viem.zeroAddress,
    to: viem.zeroAddress,
    gasUsed: '0x1',
    cumulativeGasUsed: '0x1',
    effectiveGasPrice: '0x1',
    contractAddress: null,
    transactionIndex: '0x0',
    logsBloom: '0x',
    type: '0x2',
  });
  return hash;
};
/** One transaction of the wallet: Circle's contract checks the permission and its number as the coin's contract does. */
async function transact({ from, to, data }, hash = undefined) {
  const no = (why) => (acted.push({ what: 'deposit', from, done: false, why }), receipt(false, [], hash));
  if (low(to) !== C.deposit.extension) return no('another contract');
  const {
    args: [p, b],
  } = viem.decodeFunctionData({ abi: EXT, data });
  const signer = await viem.recoverTypedDataAddress({
    domain: { name: 'USD Coin', version: '2', chainId: ARB.chainId, verifyingContract: ARB.token },
    types: {
      ReceiveWithAuthorization: [
        ['from', 'address'],
        ['to', 'address'],
        ['value', 'uint256'],
        ['validAfter', 'uint256'],
        ['validBefore', 'uint256'],
        ['nonce', 'bytes32'],
      ].map(([name, type]) => ({ name, type })),
    },
    primaryType: 'ReceiveWithAuthorization',
    message: {
      from,
      to: C.deposit.extension,
      value: p.amount,
      validAfter: p.authValidAfter,
      validBefore: p.authValidBefore,
      nonce: p.authNonce,
    },
    signature: viem.serializeSignature({ r: p.r, s: p.s, v: BigInt(p.v) }),
  });
  if (low(signer) !== low(from)) return no("the permission is somebody else's");
  if (used.has(p.authNonce)) return no('the permission was used already');
  if (Number(p.authValidBefore) * 1000 < Date.now()) return no('the permission has run out');
  if ((held.get(low(from)) ?? 0n) < p.amount) return no('not enough in the wallet');
  const fwd = viem.pad(C.deposit.forwarder, { size: 32 });
  if (low(b.mintRecipient) !== fwd || low(b.destinationCaller) !== fwd || b.destinationDomain !== 19)
    return no('the money would be lost: another receiver');
  const account = `0x${b.hookData.slice(2 + 64, 2 + 64 + 40)}`;
  used.add(p.authNonce);
  held.set(low(from), held.get(low(from)) - p.amount);
  const arrives = viem.formatUnits(p.amount - b.maxFee, 6);
  setTimeout(() => venue.money('send', { user: low(account), usdc: arrives, other: C.coreDepositWallet }), 2_000);
  acted.push({ what: 'deposit', from, account: low(account), amount: viem.formatUnits(p.amount, 6), arrives, done: true });
  return receipt(true, [], hash);
}
/** The networks as MetaMask asks them, through its own provider: what gas costs, what the wallet holds, and a signed transaction. */
async function wallets(c, q) {
  const { method, params = [] } = q;
  const GWEI = 10_000_000n;
  switch (method) {
    case 'net_version':
      return String(c.chainId);
    case 'eth_getBalance':
      return hex(10n ** 15n);
    case 'eth_gasPrice':
    case 'eth_maxPriorityFeePerGas':
      return hex(GWEI);
    case 'eth_estimateGas':
      return hex(300_000);
    case 'eth_getTransactionCount':
      return hex(nonces.get(low(params[0])) ?? 0);
    case 'eth_getCode':
      return low(params[0]) === C.deposit.extension || low(params[0]) === c.token ? '0x6000' : '0x';
    case 'eth_feeHistory': {
      const n = Number(params[0]);
      const rewards = (params[2] ?? []).map(() => hex(GWEI));
      return {
        oldestBlock: hex(head() - n),
        baseFeePerGas: Array.from({ length: n + 1 }, () => hex(GWEI)),
        gasUsedRatio: Array.from({ length: n }, () => 0.5),
        reward: Array.from({ length: n }, () => rewards),
      };
    }
    case 'eth_getBlockByNumber':
      return {
        ...chain(c, q),
        baseFeePerGas: hex(GWEI),
        gasLimit: hex(30_000_000),
        gasUsed: '0x1',
        miner: viem.zeroAddress,
        transactions: [],
      };
    case 'eth_sendRawTransaction': {
      const tx = viem.parseTransaction(params[0]);
      const from = low(await viem.recoverTransactionAddress({ serializedTransaction: params[0] }));
      if (tx.chainId !== c.chainId) throw new Error('signed for another network');
      nonces.set(from, (tx.nonce ?? 0) + 1);
      return await transact({ from, to: tx.to, data: tx.data }, viem.keccak256(params[0]));
    }
    default:
      return chain(c, q);
  }
}
const nonces = new Map();

function chain(c, { method, params = [] }) {
  const at = (x) => (x === 'latest' || x === undefined ? head() : Number.parseInt(x, 16));
  switch (method) {
    case 'eth_chainId':
      return hex(c.chainId);
    case 'eth_blockNumber':
      return hex(head());
    case 'eth_getBlockByNumber':
      return {
        number: hex(at(params[0])),
        timestamp: hex(Math.floor((T0 + at(params[0]) * BLOCK_MS) / 1000)),
        hash: txHash(),
        transactions: [],
      };
    case 'eth_getLogs': {
      const { address, topics, fromBlock, toBlock } = params[0];
      if (c !== ARB) return [];
      return logs.filter(
        (l) =>
          l.address === low(address) && l.topics[0] === topics[0] && at(l.blockNumber) >= at(fromBlock) && at(l.blockNumber) <= at(toBlock),
      );
    }
    case 'eth_getTransactionReceipt':
      return receipts.get(params[0]) ?? null;
    case 'eth_getTransactionByHash':
      return receipts.has(params[0]) ? { hash: params[0], blockNumber: receipts.get(params[0]).blockNumber } : null;
    case 'eth_call': {
      const { data, to } = params[0];
      if (low(to) === c.token && data.startsWith('0x70a08231'))
        return `0x${word(c === ARB ? (held.get(`0x${low(data).slice(-40)}`) ?? 0n) : 0n)}`;
      return '0x';
    }
    default:
      throw new Error(`this network doesn't answer ${method}`);
  }
}
/** The network beside the exchange: what Circle asks for a way out, and that it is open. */
function beside({ method, params = [] }) {
  if (method === 'eth_gasPrice') return hex(100_000_000);
  if (method === 'eth_call') return params[0].data.startsWith(viem.toFunctionSelector('paused()')) ? `0x${word(0)}` : `0x${word(200_000)}`;
  throw new Error(`this network doesn't answer ${method}`);
}

// ---- the exchange's own front ----
const gone = new Set();
/** The ways out, which packages/pretend-venue doesn't know: the same rules for the signer, the number and the balance. */
async function wayOut({ action, nonce, signature: s }) {
  const no = (response) => (acted.push({ what: action.type, done: false, why: response }), { status: 'err', response });
  if (action.hyperliquidChain !== 'Mainnet') return no('another network');
  const fast = action.type === 'sendToEvmWithData';
  const primaryType = `HyperliquidTransaction:${fast ? 'SendToEvmWithData' : 'Withdraw'}`;
  const fields = USER_SIGNED_TYPES[primaryType];
  const message = Object.fromEntries(fields.map(({ name, type }) => [name, type === 'uint64' ? BigInt(action[name]) : action[name]]));
  const user = low(
    await viem.recoverTypedDataAddress({
      domain: {
        name: 'HyperliquidSignTransaction',
        version: '1',
        chainId: Number(action.signatureChainId),
        verifyingContract: viem.zeroAddress,
      },
      types: { [primaryType]: fields },
      primaryType,
      message,
      signature: viem.serializeSignature({ r: s.r, s: s.s, v: BigInt(s.v) }),
    }),
  );
  if (gone.has(`${user}:${nonce}`)) return no(`Invalid nonce: duplicate nonce ${nonce}`);
  const free = Number(venue.ask({ type: 'clearinghouseState', user }).withdrawable);
  // External: the first thing an account sends out costs it a dollar, and the gas is on top.
  const first = ![...gone].some((g) => g.startsWith(user));
  const fee = fast ? (first ? 1.004 : 0.004) : 1;
  if (Number(action.amount) + (fast ? fee : 0) > free) return no('Insufficient balance for withdrawal.');
  gone.add(`${user}:${nonce}`);
  acted.push({
    what: action.type,
    user,
    amount: action.amount,
    to: fast ? action.destinationRecipient : action.destination,
    nonce,
    done: true,
  });
  const units = viem.parseUnits(action.amount, 6);
  const to = low(fast ? action.destinationRecipient : action.destination);
  const pay = (net, rows) => {
    held.set(to, (held.get(to) ?? 0n) + net);
    receipt(true, rows);
  };
  if (!fast) {
    venue.money('withdraw', { user, usdc: `-${viem.formatUnits(units - 1_000_000n, 6)}`, fee: '1', nonce: nonce * 1000 });
    setTimeout(() => pay(units - 1_000_000n, []), 3_000);
  } else {
    venue.money('send', { user, usdc: `-${action.amount}`, fee: String(fee), other: '0x2000000000000000000000000000000000000000', nonce });
    const kept = 200_000n;
    const bytes = (n) => '00'.repeat(n);
    const bare = (a) => low(a).slice(2);
    const body =
      bytes(48) +
      bare(to) +
      word(units) +
      bytes(12) +
      bare(C.coreDepositWallet) +
      bytes(32) +
      word(kept) +
      bytes(64) +
      bare(user) +
      BigInt(nonce).toString(16).padStart(16, '0') +
      bytes(8);
    const data = `0x${word(19)}${addr(C.tokenMessenger)}${word(96)}${word(body.length / 2)}${body}${'0'.repeat((64 - (body.length % 64)) % 64)}`;
    setTimeout(
      () =>
        pay(units - kept, [
          { address: C.messageTransmitter, topics: [MESSAGE], data },
          { address: ARB.token, topics: [TRANSFER, `0x${addr(viem.zeroAddress)}`, `0x${addr(to)}`], data: `0x${word(units - kept)}` },
        ]),
      3_000,
    );
  }
  return { status: 'ok', response: { type: 'default' } };
}
const cloidsOf = (action) => (action.orders ?? []).map((o) => ({ id: o.c, buy: o.b, size: o.s, closes: o.r, stop: Boolean(o.t?.trigger) }));
async function exchange(pathname, text, res, req) {
  const say = (body, status = 200) =>
    void res.writeHead(status, { 'content-type': 'application/json' }).end(typeof body === 'string' ? body : JSON.stringify(body));
  const body = JSON.parse(text);
  if (mute?.now) return void mute.waiting.push(() => req.socket.destroy());
  const fault = deaf && (deaf.what === body.action?.type || deaf.what === body.type) ? deaf : null;
  if (fault && (fault.times -= 1) <= 0) deaf = null;
  if (pathname === '/exchange' && ['withdraw3', 'sendToEvmWithData'].includes(body.action.type)) {
    const answer = await wayOut(body);
    return fault ? void req.socket.destroy() : say(answer);
  }
  if (pathname === '/info' && body.type === 'subAccounts') return say('null');
  if (hold && pathname === '/exchange' && body.action.type === 'order' && body.action.orders.every((o) => o.r && !o.t?.trigger)) {
    hold = false;
    await new Promise((go) => heldBack.push(go));
    // Whoever sent it is gone: it was never sent whole.
    if (req.socket.destroyed) return;
  }
  let got;
  try {
    got = await fetch(new URL(pathname, inner), { method: 'POST', headers: { 'content-type': 'application/json' }, body: text });
    got = { status: got.status, text: await got.text() };
  } catch {
    if (pathname === '/exchange') acted.push({ what: body.action.type, orders: cloidsOf(body.action), nonce: body.nonce, answer: 'lost' });
    if (mute && pathname === '/exchange' && body.action.type === 'order') {
      mute.now = true;
      return void mute.waiting.push(() => req.socket.destroy());
    }
    return void req.socket.destroy();
  }
  if (pathname === '/exchange')
    acted.push({ what: body.action.type, orders: cloidsOf(body.action), nonce: body.nonce, answer: got.text.slice(0, 300) });
  if (mute && pathname === '/exchange' && body.action.type === 'order') {
    mute.now = true;
    return void mute.waiting.push(() => req.socket.destroy());
  }
  if (moves !== null && pathname === '/exchange' && body.action.type === 'order') {
    times('BTC', moves);
    moves = null;
  }
  if (fault) return void req.socket.destroy();
  if (got.status === 200 && pathname === '/info') {
    const answer = JSON.parse(got.text);
    if (clock !== 0 && typeof answer.time === 'number') return say({ ...answer, time: answer.time + clock });
    if (body.type === 'allMids') return say({ ...answer, HYPE: '40' });
    if (tamper?.what === 'position' && body.type === 'clearinghouseState' && answer.assetPositions?.length > 0) {
      tamper = (tamper.times -= 1) > 0 ? tamper : null;
      for (const p of answer.assetPositions) p.position.szi = (Number(p.position.szi) * 2).toFixed(5);
      return say(answer);
    }
  }
  say(got.text, got.status);
}

const FEES = [
  { finalityThreshold: 1000, minimumFee: 0, forwardFee: { low: 200000, med: 200000, high: 200000 } },
  { finalityThreshold: 2000, minimumFee: 0, forwardFee: { low: 200000, med: 200000, high: 200000 } },
];
const asked = new Map();
const front = https.createServer({ key: fs.readFileSync(`${TLS}/key.pem`), cert: fs.readFileSync(`${TLS}/cert.pem`) }, async (req, res) => {
  const host = String(req.headers.host).split(':')[0];
  asked.set(host, (asked.get(host) ?? 0) + 1);
  try {
    let text = '';
    for await (const part of req) text += part;
    const { pathname } = new URL(req.url, 'https://x');
    if (host === new URL(HL_MAINNET.apiUrl).host) return await exchange(pathname, text, res, req);
    if (host === new URL(C.deposit.feesUrl).host)
      return void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(FEES));
    const c = C.chains.find((one) => new URL(one.rpcUrl).host === host);
    const infura = host === 'arbitrum-mainnet.infura.io' ? ARB : /^[a-z-]+\.infura\.io$/.test(host) ? { chainId: 1, token: '0x' } : null;
    if (!c && !infura && !text.includes('"jsonrpc"') && host !== new URL(C.hyperEvmRpcUrl).host) return void res.writeHead(404).end();
    const on = infura
      ? (q) => wallets(infura, q)
      : c
        ? (q) => (process.env.MM ? wallets(c, q) : chain(c, q))
        : host === new URL(C.hyperEvmRpcUrl).host
          ? beside
          : null;
    if (on === null) throw new Error(`nobody answers for ${host}`);
    const q = JSON.parse(text);
    const one = async (x) => {
      try {
        return { jsonrpc: '2.0', id: x.id, result: await on(x) };
      } catch (e) {
        return { jsonrpc: '2.0', id: x.id, error: { code: -32601, message: e.message } };
      }
    };
    res
      .writeHead(200, { 'content-type': 'application/json' })
      .end(JSON.stringify(await (Array.isArray(q) ? Promise.all(q.map(one)) : one(q))));
  } catch (error) {
    console.error('far:', error);
    if (!res.headersSent) res.writeHead(599).end(String(error));
  }
});
front.on('upgrade', (req, socket, first) => {
  const to = net.connect(Number(inner.port), '127.0.0.1', () => {
    to.write(
      `GET ${req.url} HTTP/1.1\r\n${Object.entries(req.headers)
        .map(([k, v]) => `${k}: ${v}`)
        .join('\r\n')}\r\n\r\n`,
    );
    to.write(first);
    socket.pipe(to).pipe(socket);
  });
  to.on('error', () => socket.destroy());
  socket.on('error', () => to.destroy());
});
front.listen(443, '127.0.0.1');

/** For the walk alone. */
http
  .createServer(async (req, res) => {
    let text = '';
    for await (const part of req) text += part;
    const q = text === '' ? {} : JSON.parse(text);
    const say = (body) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body ?? null));
    try {
      switch (new URL(req.url, 'http://x').pathname) {
        case '/blank':
          return void res.writeHead(200, { 'content-type': 'text/html' }).end('<p>TEST</p>');
        case '/reset':
          acted = [];
          tamper = null;
          deaf = null;
          hold = false;
          clock = 0;
          mute = null;
          moves = null;
          for (const go of heldBack.splice(0)) go();
          venue.calm();
          return say();
        case '/wallet':
          held.set(low(q.owner), viem.parseUnits(q.usdc, 6));
          return say();
        case '/transact':
          return say(await transact(q));
        case '/aim':
          venue.aim(q);
          return say();
        case '/deaf':
          deaf = q;
          return say();
        case '/mode':
          venue.world.setMode(low(q.user), q.mode);
          return say();
        case '/hold':
          hold = true;
          return say();
        case '/go':
          hold = false;
          for (const go of heldBack.splice(0)) go();
          return say();
        case '/tamper':
          tamper = q;
          return say();
        case '/hand':
          venue.byHand(q.user, { coin: q.coin, size: q.size });
          return say();
        case '/mute':
          for (const end of mute?.waiting ?? []) end();
          mute = q.on ? { now: false, waiting: [] } : null;
          return say();
        case '/clock':
          clock = q.ms;
          return say();
        case '/times':
          times(q.coin, q.by);
          return say();
        case '/moves':
          moves = q.by;
          return say();
        case '/marks':
          venue.marks(q);
          return say();
        case '/deposit':
          venue.deposit(low(q.user), q.usdc);
          return say();
        case '/state':
          return say({
            acted,
            held: heldBack.length,
            asked: Object.fromEntries(asked),
            wallet: viem.formatUnits(held.get(low(q.owner)) ?? 0n, 6),
            account: venue.truth(low(q.owner)),
          });
      }
    } catch (error) {
      console.error('far:', error);
      res.writeHead(500).end(String(error));
    }
  })
  .listen(9_100, '127.0.0.1', () => console.log('far ready'));
