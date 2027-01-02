// The world Bombadil plays in, on a walk's machine on GitHub and nowhere else. It stands between the browser and the app under the app's own name and
// adds three things under /__world/ that no browser test has by itself:
//   begin    the same person with a clean account, prices where they began, and signed in: every run starts alike, so a fault can be played again
//   truth    what the exchange really holds, and every order that left the browser beside every press that said yes to one
//   weather  an answer that gets lost after the order arrived, an order that never arrives, refusals, slowness, a cut line, a price that jumps
import http2 from 'node:http2';
import https from 'node:https';
import tls from 'node:tls';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { judge } from './judge.mjs';
import { hearsMoves, judgeMoves, micro, underway, unseen } from './moved.mjs';

const OF_ONE_LINE = new Set(['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'upgrade']);
export const PRICES = { BTC: 60000, ETH: 3000, SOL: 150 };
/** Whom the person pays: nobody's addresses, so nothing ever comes back from there. */
export const FRIENDS = ['1', '2', '3'].map((n) => `0x${n.repeat(36)}5${n}7${n}`);
/** How fine an amount of each may be, in decimals. */
const FINE = { BTC: 5, ETH: 4, SOL: 2 };
const body = async (stream) => Buffer.concat(await Array.fromAsync(stream));
/** The line ends here, and the browser never learns why. */
const gone = (res) => void (res.stream ?? res).destroy();
const parsed = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

/**
 * `kit` is the walk's own (tooling/walk/kit.mjs). `jar` and `kept` are what the browser of somebody signed in holds, its cookies and its memory (the key
 * it trades with among it), `owner` is their wallet. `mood` says what a run may meet: 'fair', 'storm', 'two devices', 'all', or 'money' for the
 * rooms where money lives. There their own wallet signs by itself, as on the beta, so they really move dollars. `book` outlives a run and a world:
 * what earlier ones sent and had gone by then. `plant` makes one thing wrong on purpose (plants.mjs).
 */
export async function world({
  kit,
  owner,
  jar,
  kept,
  book = {},
  mood = 'all',
  start = 'day',
  plant = null,
  keys = path.join(process.env.RUNNER_TEMP, 'door'),
}) {
  const [host, port] = kit.here.door.split(':');
  // The chain is asked as the life test asks it. That file runs on a walk's machine alone, so it comes only when it is needed.
  const money = mood === 'money';
  const { DOLLAR, node, onChain, transfers } = money ? await import('../life/world.mjs') : {};
  const { TEST_VENUE_DEPOSIT_ADDRESS: DOOR } = money ? await import('../scripts/local-test-venue.mjs') : {};
  const exchange = async (at, more) => {
    const r = await fetch(kit.here.exchange + at, {
      ...(more && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(more) }),
      signal: AbortSignal.timeout(10_000),
    });
    const said = await r.json().catch(() => null);
    if (!r.ok) throw new Error(`the exchange said ${r.status} to ${at}: ${JSON.stringify(said).slice(0, 200)}`);
    return said;
  };
  const account = { venueId: (await exchange('/venue')).venue.id, owner, subAccount: null };
  const agent = JSON.parse(Object.entries(kept).find(([name]) => name.includes('kept-trading-key'))[1]);
  const ours = createRequire(path.resolve('packages/venue-practice/package.json'));
  const { privateKeyToAccount } = ours('viem/accounts');
  const moves = money ? hearsMoves({ parse: ours('viem').parseTransaction, door: DOOR, dollar: DOLLAR }) : () => null;
  const signer = privateKeyToAccount(agent.privateKey);

  /** One run's memory. A new one begins with each browser. */
  const fresh = () => ({
    began: Date.now(),
    yes: [],
    sent: [],
    weather: [],
    sky: null,
    until: 0,
    lose: 0,
    never: 0,
    elsewhere: 0,
    prices: { ...PRICES },
    runs: now.runs + 1,
    ready: false,
    marks: [],
  });
  const failed = [];
  /** What the browser sent in earlier runs, and the transfers that a world made itself, by their hash: those are nobody's fault. */
  const [moved, worlds] = [(book.moved ??= []), (book.worlds ??= new Set())];
  /** What had gone and come before this run. Everything after it is this run's. */
  book.base ??= { left: 0, out: 0, arrived: 0n, credited: 0n };
  // What this world itself paid into trading since then. It is credited there and never left the person's hand.
  book.put ??= 0n;
  let now = { runs: 0 };
  now = fresh();

  async function direct(intent) {
    const by = { role: 'agent', address: agent.address };
    const prepared = await exchange('/prepare', { account, signer: by, intent }).catch((e) => {
      throw new Error(
        `${e.message} (${intent.kind} ${intent.side ?? ''} ${intent.amount ?? ''} ${intent.symbol ?? ''} ${intent.clientOrderKey ?? ''})`,
      );
    });
    const { domain, types, primaryType, message } = prepared.typedData;
    const signature = await signer.signTypedData({ domain, types, primaryType, message });
    return exchange('/submit', { prepared, signature: { digest: prepared.digest, signature, signedBy: agent.address } });
  }
  const ofAccount = async (at) => (await exchange(at, { account })).value;
  const mark = (coin, price) => exchange('/test/set-mark', { symbol: `${coin}-PERP`, price: String(price) });

  const market = (symbol, side, amount, at, reduceOnly, clientOrderKey) => ({
    kind: 'place_order',
    symbol,
    side,
    type: 'market',
    amount,
    price: String(Number((Number(at) * (side === 'buy' ? 1.1 : 0.9)).toPrecision(5))),
    timeInForce: 'IOC',
    reduceOnly,
    clientOrderKey,
    builderFee: null,
  });

  async function clean() {
    for (const coin of Object.keys(PRICES)) await exchange('/test/set-depth', { symbol: `${coin}-PERP`, dollars: '50000' });
    for (let go = 0; go <= 3; go++) {
      const orders = await ofAccount('/open-orders');
      if (orders.length)
        await direct({
          kind: 'cancel_orders',
          orders: orders.map((o) => ({ symbol: o.symbol, venueClientOrderId: o.venueClientOrderId })),
        }).catch(() => {});
      const positions = await ofAccount('/positions');
      if (!orders.length && !positions.length) break;
      if (go === 3) throw new Error(`the account does not come clean: ${positions.length} trades and ${orders.length} orders stay`);
      for (const p of positions) {
        await direct(
          market(p.symbol, p.side === 'long' ? 'sell' : 'buy', p.size, p.markPrice, true, `world:${Date.now()}:${go}:${p.symbol}`),
        );
      }
    }
    for (const [coin, price] of Object.entries(PRICES)) await mark(coin, price);
  }

  /**
   * Where a run begins. Most faults lie in the middle of somebody's day and random presses rarely get there from an empty account, so most runs begin in one:
   * a long with its stop, a short that only half a stop covers, and two orders that wait.
   */
  async function day() {
    const key = (what) => `world:${now.runs}:${Date.now()}:${what}`;
    const near = (coin, by) => String(Number((PRICES[coin] * by).toPrecision(5)));
    const trade = async (coin, side, amount, covered, stop) => {
      const entry = key(coin);
      const out = side === 'buy' ? 'sell' : 'buy';
      const symbol = `${coin}-PERP`;
      const limit = near(coin, stop * (side === 'buy' ? 0.9 : 1.1));
      await direct(market(symbol, side, amount, PRICES[coin], false, entry));
      await direct({
        kind: 'place_order',
        symbol,
        side: out,
        type: 'market',
        amount: covered,
        price: limit,
        timeInForce: 'IOC',
        reduceOnly: true,
        clientOrderKey: `${entry}:stop`,
        trigger: { price: near(coin, stop), source: 'mark', role: 'stop_loss' },
        builderFee: null,
      });
    };
    const waits = (coin, side, amount, by) =>
      direct({
        kind: 'place_order',
        symbol: `${coin}-PERP`,
        side,
        type: 'limit',
        amount,
        price: near(coin, by),
        timeInForce: 'GTC',
        reduceOnly: false,
        clientOrderKey: key(`${coin}:waits`),
        builderFee: null,
      });
    await trade('BTC', 'buy', '0.02', '0.02', 0.96);
    await trade('SOL', 'sell', '8', '4', 1.05);
    await waits('ETH', 'buy', '0.3', 0.97);
    await waits('BTC', 'sell', '0.01', 1.04);
  }

  /** Asks the app itself, past this world. */
  const ask = (method, at, headers, sending) =>
    new Promise((ok, no) => {
      const r = https.request(
        { host, port, servername: kit.HOST, ca: kit.here.cert, method, path: at, headers: { ...headers, host: kit.HOST } },
        ok,
      );
      r.on('error', no);
      r.end(sending);
    });
  /** The jar outlives a run, as all runs share one sign-in: the key that trades belongs to it, and each answer may bring a newer cookie. */
  const keep = (set) => {
    for (const one of [].concat(set ?? [])) jar.set(`${one.slice(0, one.indexOf('='))} ${/;\s*path=([^;]+)/i.exec(one)?.[1] ?? '/'}`, one);
  };

  // A lost answer that waits for its order is no weather yet: counted as one it would excuse everything until somebody sends again.
  const calm = () => now.sky === null && Date.now() > now.until;
  const strikes = (run) => (run.until = Math.max(run.until, Date.now() + 1000));
  /** The person's own wallet, asked of the chain. Dollars in millionths, ETH in 10^-18. */
  const wallet = async () => {
    const [dollars, eth] = await Promise.all([onChain(owner), node('eth_getBalance', [owner, 'latest'])]);
    return { dollars: String(Number(dollars) / 1e6), eth: String(Number(BigInt(eth)) / 1e18) };
  };
  /** Real test dollars on the test chain, from or to whoever gave the person their first ones. */
  const dollars = (way, amount) => (book.giving = give(way, amount));
  async function give(way, amount) {
    const payer = (await transfers(owner)).find((x) => x.to === owner.toLowerCase())?.from;
    if (!payer) throw new Error('nobody ever sent this person a dollar');
    worlds.add(await pays(...(way === 'arrive' ? [payer, owner] : [owner, payer]), BigInt(Math.round(amount * 1e6))));
  }
  async function pays(from, to, units) {
    const data = `0xa9059cbb${to.slice(2).toLowerCase().padStart(64, '0')}${units.toString(16).padStart(64, '0')}`;
    await node('anvil_impersonateAccount', [from]);
    // Whoever gives has to pay the network. The person keeps exactly the ETH they have, as the page shows it.
    const had = await node('eth_getBalance', [from, 'latest']);
    await node('anvil_setBalance', [from, '0x8ac7230489e80000']);
    const hash = await node('eth_sendTransaction', [{ from, to: DOLLAR, data }]);
    await node('anvil_setBalance', [from, had]);
    return hash;
  }

  /** Every dollar that left one of the person's places by itself, as the exchange and the chain tell it, oldest first, and what of it has come. */
  async function departed() {
    const [chain, departures, deposits] = await Promise.all([transfers(owner), ofAccount('/departures'), ofAccount('/deposits')]);
    // One of our own can be in a block before its hash is noted, and would look like a dollar that nobody sent.
    await book.giving?.catch(() => {});
    const me = owner.toLowerCase();
    const first = chain.find((x) => x.to === me)?.tx;
    const theirs = chain.filter((x) => x.tx !== first && !worlds.has(x.tx) && x.from !== x.to);
    return {
      left: theirs.filter((x) => x.from === me).map(({ to, amount }) => ({ way: to === DOOR ? 'in' : 'pay', to, amount })),
      out: departures.map((x) => ({ way: 'out', to: x.destination.toLowerCase(), amount: micro(x.amount) + micro(x.accountFee ?? '0') })),
      // What the exchange keeps of a withdrawal never comes.
      fees: departures.map((x) => micro(x.accountFee ?? '0')),
      arrived: theirs.filter((x) => x.to === me).reduce((n, x) => n + x.amount, 0n),
      credited: deposits.filter((x) => x.status === 'credited').reduce((n, x) => n + micro(x.amount), 0n),
    };
  }
  async function since() {
    const [now, { base }] = [await departed(), book];
    const fees = now.fees.slice(base.out).reduce((n, x) => n + x, 0n);
    return {
      left: [...now.left.slice(base.left), ...now.out.slice(base.out)],
      arrived: now.arrived - base.arrived + fees,
      credited: now.credited - base.credited,
    };
  }
  /** Seconds between two blocks. A planted fault about dollars on their way needs them to be there for a while. */
  const BLOCKS = plant?.blocks ?? 5;
  /** Blocks come at once until it is so: a second, and not fifteen. */
  async function mined(what, is) {
    for (const end = Date.now() + 60_000; ; await kit.wait(250)) {
      await node('evm_mine');
      const so = await is();
      if (so === true) return;
      if (Date.now() > end) throw new Error(`${what} never came${so ? ` (${so})` : ''}`);
    }
  }
  /** Nothing is on its way any more, the wallet can pay the network again, and some $1,000 lie in it and the rest in trading, whatever earlier runs moved. */
  async function lands() {
    await node('evm_setIntervalMining', [BLOCKS]);
    await mined('dollars of the last run', async () => {
      const { out, in: into } = underway(await since());
      return (!out && into === -book.put) || `still out ${out}, still in ${into + book.put}`;
    });
    const has = await onChain(owner);
    if (has < 600_000_000n) await dollars('arrive', 500);
    else if (has > 1_500_000_000n) {
      const [much, { credited }] = [has - 1_000_000_000n, await departed()];
      worlds.add(await pays(owner, DOOR, much));
      book.put += much;
      await mined('dollars that go back to trading', async () => (await departed()).credited >= credited + much);
    }
    await node('evm_mine');
    await node('anvil_setBalance', [owner, '0x38d7ea4c68000']);
    // The chain and the exchange are asked one beside the other: one that leaves in between would stand in the one and not in the other, for good.
    let now = null;
    await mined('a quiet moment', async () => {
      const [before, { out, in: into }] = [now, underway(await since())];
      now = await departed();
      const same = before && ['left', 'out'].every((way) => before[way].length === now[way].length) && before.arrived === now.arrived;
      return (same && !out && into === -book.put) || `still out ${out}, still in ${into + book.put}`;
    });
    book.base = { left: now.left.length, out: now.out.length, arrived: now.arrived, credited: now.credited };
    book.put = 0n;
  }
  const plain = (units) => `${units / 1_000_000n}.${String(units % 1_000_000n).padStart(6, '0')}`;
  /** What of the person's dollars is between two places, and which of the sent ones nobody has seen leave. */
  async function onTheWay() {
    const all = await since();
    const { out, in: into } = underway(all);
    const sent = now.sent.filter((one) => one.way);
    return {
      moves: { sent, left: all.left },
      way: String(Number(out + into) / 1e6),
      paying: plain(unseen(sent, all.left, 'pay')),
      entering: plain(unseen(sent, all.left, 'in')),
    };
  }

  async function truth() {
    const [positions, orders, balances, own, { moves: went, ...way } = {}] = await Promise.all([
      ofAccount('/positions'),
      ofAccount('/open-orders'),
      ofAccount('/balances'),
      money ? wallet() : null,
      money ? onTheWay() : undefined,
    ]);
    const dollars = balances.find((b) => b.asset === 'USDC');
    const seen = {
      at: Date.now(),
      began: now.began,
      mood,
      calmFor: calm() ? Date.now() - Math.max(now.until, now.began) : 0,
      positions: positions.map((p) => ({
        market: p.symbol,
        side: p.side,
        size: p.size,
        entry: p.entryPrice,
        mark: p.markPrice,
        pnl: p.unrealisedPnl,
      })),
      orders: orders.map((o) => ({
        ref: o.venueOrderId,
        id: o.venueClientOrderId,
        market: o.symbol,
        side: o.side,
        left: o.remaining,
        price: o.trigger?.price ?? o.price,
        role: o.trigger?.role ?? null,
        state: o.trigger?.state ?? null,
        reduceOnly: o.reduceOnly,
        waits: o.waitsForEntry === true,
        parent: o.parentClientOrderId ?? null,
      })),
      free: dollars?.free ?? null,
      total: dollars?.total ?? null,
      wallet: own && { ...own, ...way },
      prices: now.prices,
    };
    return {
      ...seen,
      wrong: [
        ...judge({ ...seen, yes: now.yes, sent: now.sent.filter((one) => !one.way), elsewhere: now.elsewhere, marks: now.marks }),
        ...(went ? judgeMoves({ ...went, yes: now.yes, before: moved, owner, door: DOOR }) : []),
      ],
      left: went?.left.length ?? 0,
      sends: now.sent.length,
      yeses: now.yes.length,
    };
  }

  /** The same person on another device, which this page only hears about from the exchange. */
  async function elsewhere(does, symbol) {
    const [trade] = (await ofAccount('/positions')).filter((p) => p.symbol === symbol);
    now.elsewhere = Date.now();
    if (does === 'cancels') {
      const all = (await ofAccount('/open-orders')).filter((o) => o.symbol === symbol);
      if (all.length)
        await direct({ kind: 'cancel_orders', orders: all.map((o) => ({ symbol, venueClientOrderId: o.venueClientOrderId })) });
    } else if (trade) {
      const half = (Number(trade.size) / 2).toFixed(FINE[symbol.split('-')[0]]);
      const amount = does === 'closes' || !(Number(half) > 0) ? trade.size : half;
      const buys = (trade.side === 'long') === (does === 'adds');
      await direct(
        market(symbol, buys ? 'buy' : 'sell', amount, trade.markPrice, does !== 'adds', `elsewhere:${Date.now()}:${now.weather.length}`),
      );
    }
  }

  const SKIES = { slow: 6000, down: 5000, half: 6000, cut: 4000 };
  async function weather({ kind, coin, by }) {
    now.weather.push({ at: Date.now() - now.began, kind, coin, by });
    if (kind === 'lost answer') now.lose = 1;
    else if (kind === 'never arrives') now.never = 1;
    else if (kind === 'price') {
      now.prices[coin] = Number((now.prices[coin] * by).toPrecision(5));
      now.marks.push({ at: Date.now(), market: `${coin}-PERP`, price: now.prices[coin] });
      await mark(coin, now.prices[coin]);
    } else if (kind === 'slow chain') {
      // No block for a while: what was sent is on its way for so long.
      await node('evm_setIntervalMining', [3600]);
      const mine = now;
      setTimeout(() => mine === now && node('evm_setIntervalMining', [BLOCKS]).catch((e) => failed.push(kit.why(e))), 30_000).unref();
    } else if (kind.startsWith('dollars ')) await dollars(kind.slice(8), by);
    else if (kind.startsWith('elsewhere ')) await elsewhere(kind.slice(10), `${coin}-PERP`);
    else if (kind === 'thin book') await exchange('/test/set-depth', { symbol: `${coin}-PERP`, dollars: String(by) });
    else if (SKIES[kind]) {
      now.sky = kind;
      now.until = Date.now() + SKIES[kind];
      if (kind === 'cut') await exchange('/test/cut-line', { seconds: 4 });
      const mine = now;
      setTimeout(() => (mine.sky = null), SKIES[kind]).unref();
    }
  }

  /** What a planted fault does to an order that has just been taken. */
  const AFTER = {
    again: async (one) => {
      const o = one.intent?.kind === 'place_orders' ? one.intent.orders[0] : one.intent;
      if (o?.kind !== 'place_order' || o.trigger) return;
      const name = `${one.name}-again`;
      now.sent.push({ ...one, at: Date.now(), name, said: undefined });
      await direct({ ...o, clientOrderKey: name });
    },
    /** The same dollars leave once more, past the browser. `named`: as if the browser had sent a second one. */
    movesAgain: async (one) => {
      if (one.way !== 'pay' && one.way !== 'in') return;
      await pays(owner, one.to, one.amount);
    },
    movesAnother: async (one) => {
      if (one.way) now.sent.push({ ...one, at: Date.now(), name: `${one.name}-again` });
    },
    strip: async () => {
      await kit.wait(300);
      const stops = (await ofAccount('/open-orders')).filter((o) => o.trigger?.role === 'stop_loss');
      if (stops.length)
        await direct({ kind: 'cancel_orders', orders: stops.map((o) => ({ symbol: o.symbol, venueClientOrderId: o.venueClientOrderId })) });
    },
  };

  const begin = async (room) => {
    moved.push(...now.sent.filter((one) => one.way));
    now = fresh();
    await Promise.all([clean(), money && lands()]);
    if (start === 'day') await day();
    now = { ...fresh(), runs: now.runs, ready: true };
    return {
      cookies: [...jar.values()],
      page: `<!doctype html><title>begin</title><script>
      localStorage.clear(); sessionStorage.clear();
      for (const [k, v] of Object.entries(${JSON.stringify(kept).replace(/</g, '\\u003c')})) localStorage.setItem(k, v);
      location.replace(${JSON.stringify(room)});</script>`,
    };
  };

  const answers = async (req, res, at) => {
    const json = (what, status = 200) =>
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(what));
    if (at.pathname === '/__world/begin') {
      const { cookies, page } = await begin(at.searchParams.get('room') ?? '/trade/futures');
      return res.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'no-store', 'set-cookie': cookies }).end(page);
    }
    // Until the account stands as it should there is nothing to hold the page against.
    if (at.pathname === '/__world/truth') return json(now.ready ? await truth() : null);
    if (at.pathname === '/__world/ears.js')
      return res
        .writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-store' })
        .end(readFileSync(new URL('./ears.js', import.meta.url)));
    if (at.pathname === '/__world/plant.js') return res.writeHead(200, { 'content-type': 'text/javascript' }).end(plant?.page ?? '');
    const said = parsed((await body(req)).toString());
    if (at.pathname === '/__world/yes') now.yes.push({ ...said, at: Date.now() });
    else if (at.pathname === '/__world/weather') await weather(said);
    return json({ ok: true });
  };

  /** What an order that leaves the browser is, kept under its own name. */
  const intents = new Map();
  const server = http2.createSecureServer({
    key: readFileSync(path.join(keys, 'key.pem')),
    cert: readFileSync(path.join(keys, 'cert.pem')),
    allowHTTP1: true,
  });
  server.on('request', async (req, res) => {
    try {
      const at = new URL(req.url, kit.PUBLIC);
      if (at.pathname.startsWith('/__world/')) return await answers(req, res, at);
      const mine = now;
      const api = at.pathname.startsWith('/api/');
      const sending = req.method === 'GET' || req.method === 'HEAD' ? undefined : await body(req);
      if (api && mine.sky === 'slow') {
        await kit.wait(1500 + Math.random() * 2500);
        // A page that is gone took its question back. Passed on late, an old sign-in would look stolen and end every other one.
        if (at.pathname.endsWith('/auth.refresh') && (res.stream ?? res).destroyed) return;
      }
      if (api && (mine.sky === 'down' || (mine.sky === 'half' && Math.random() < 0.5)))
        return void res.writeHead(503, { 'content-type': 'application/json' }).end('{"code":"unavailable","message":"TEST weather"}');
      const said = sending?.length ? parsed(sending.toString()) : null;
      if (at.pathname === '/api/v1/venue/prepare' && said?.intent) {
        const name = said.actionKey ?? said.intent.actionKey ?? said.intent.clientOrderKey;
        if (name) intents.set(name, { intent: said.intent, reviewedAt: said.reviewedAt ?? null });
      }
      let entry = null;
      const move = moves(at.pathname, said);
      if (move || (at.pathname === '/api/v1/venue/submit' && said?.actionKey)) {
        entry = {
          at: Date.now(),
          ...(move ?? { name: said.actionKey, ...(intents.get(said.actionKey) ?? { intent: said.intent ?? null }) }),
          went: 'on its way',
        };
        mine.sent.push(entry);
        if (mine.never) {
          mine.never--;
          strikes(mine);
          entry.went = 'never arrived';
          return gone(res);
        }
      }
      const headers = Object.fromEntries(Object.entries(req.headers).filter(([name]) => !name.startsWith(':') && !OF_ONE_LINE.has(name)));
      const from = await ask(req.method, req.url, { ...headers, 'accept-encoding': 'identity' }, sending);
      keep(from.headers['set-cookie']);
      const back = Object.fromEntries(Object.entries(from.headers).filter(([name]) => !OF_ONE_LINE.has(name)));
      if (entry) {
        const whole = await body(from);
        const answer = parsed(whole.toString());
        entry.went = (move && !/venue/.test(at.pathname) ? from.statusCode === 200 : /"accepted":true/.test(whole.toString()))
          ? 'accepted'
          : answer?.outcome?.definite
            ? 'refused'
            : `HTTP ${from.statusCode}`;
        if (plant?.after && entry.went === 'accepted') await AFTER[plant.after](entry).catch((e) => console.log(`world: ${kit.why(e)}`));
        if (mine.lose) {
          mine.lose--;
          strikes(mine);
          entry.went += ', answer lost';
          return gone(res);
        }
        return void res.writeHead(from.statusCode, back).end(whole);
      }
      const html = /text\/html/.test(from.headers['content-type'] ?? '');
      if (html || (plant?.answer && api && /json/.test(from.headers['content-type'] ?? ''))) {
        let text = (await body(from)).toString();
        if (html)
          text = text.replace(
            /<head[^>]*>/i,
            (head) => `${head}<script src="/__world/ears.js"></script>${plant?.page ? '<script src="/__world/plant.js"></script>' : ''}`,
          );
        else if (/^[[{]/.test(text)) text = JSON.stringify(plant.answer(JSON.parse(text)));
        delete back['content-length'];
        return void res.writeHead(from.statusCode, back).end(text);
      }
      res.writeHead(from.statusCode, back);
      from.pipe(res);
      res.on('close', () => from.destroy());
    } catch (e) {
      // A world that fails would make a green run that looked at nothing: play.mjs ends with these words.
      if (new URL(req.url, kit.PUBLIC).pathname.startsWith('/__world/')) failed.push(kit.why(e));
      if (res.headersSent) gone(res);
      else res.writeHead(502, { 'content-type': 'text/plain' }).end('the world does not answer');
    }
  });
  server.on('upgrade', (req, socket, head) => {
    if (now.sky === 'down') return void socket.destroy();
    const up = tls.connect({ host, port, servername: kit.HOST, ca: kit.here.cert, ALPNProtocols: ['http/1.1'] }, () => {
      const lines = [];
      for (let i = 0; i < req.rawHeaders.length; i += 2) lines.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
      up.write(`${req.method} ${req.url} HTTP/1.1\r\n${lines.join('\r\n')}\r\n\r\n`);
      if (head.length) up.write(head);
      up.pipe(socket).pipe(up);
    });
    for (const [a, b] of [
      [up, socket],
      [socket, up],
    ])
      a.on('error', () => b.destroy()).on('close', () => b.destroy());
  });
  await new Promise((up) => server.listen(0, '127.0.0.1', up));
  return {
    at: `127.0.0.1:${server.address().port}`,
    truth,
    log: () => ({
      yes: now.yes,
      sent: now.sent.map((one) => (one.way ? { ...one, amount: String(one.amount) } : one)),
      weather: now.weather,
      runs: now.runs,
      failed,
    }),
    close: () => server.close(),
  };
}
