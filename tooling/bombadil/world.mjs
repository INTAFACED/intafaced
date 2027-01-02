// The world Bombadil plays in, on a walk's machine on GitHub and nowhere else. It stands between the browser and the app under the app's own name and
// adds three things under /__world/ that no browser test has by itself:
//   begin    the same person with a clean account, prices where they began, and signed in: every run starts alike, so a fault can be played again
//   truth    what the exchange really holds, and every order that left the browser beside every press that said yes to one
//   weather  an answer that gets lost after the order arrived, an order that never arrives, refusals, slowness, a cut line, a price that jumps, an order
//            that fills bit by bit, a cancel that comes too late, a trade that is closed by the exchange while nobody can hear it
import http2 from 'node:http2';
import https from 'node:https';
import tls from 'node:tls';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { inSteps, judge, main, protects, turnsAround, units } from './judge.mjs';
import { asksForOrders } from './apart.mjs';
import { hearsMoves, judgeMoves, late, micro, underway, unseen } from './moved.mjs';

const OF_ONE_LINE = new Set(['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'upgrade']);
export const PRICES = { BTC: 60000, ETH: 3000, SOL: 150 };
/** Whom the person pays: nobody's addresses, so nothing ever comes back from there. */
export const FRIENDS = ['1', '2', '3'].map((n) => `0x${n.repeat(36)}5${n}7${n}`);
/** How fine an amount of each may be, in decimals. */
const FINE = { BTC: 5, ETH: 4, SOL: 2 };
/** What a few more cost there, for somebody with many trades. Nothing in a game moves them. */
const OTHERS = { XRP: 2.1, DOGE: 0.2, BNB: 600, ADA: 0.7, AVAX: 30, LINK: 20, LTC: 90 };
/**
 * Where a game may begin: today's `day`, nothing at all, and the places in a trader's day that random presses hardly reach. `reaches`: the situations
 * (tested.mjs) each is there for, so that a night can begin where the last one came least. A trade is a market order, `stop` and `targets` stand for
 * themselves, as far from the price as the number says. What waits carries its exits along.
 */
export const STARTS = {
  day: {
    coins: '0.2',
    trades: [
      { coin: 'BTC', side: 'buy', amount: '0.02', stop: ['0.02', 0.96] },
      { coin: 'SOL', side: 'sell', amount: '8', stop: ['4', 1.05] },
    ],
    waits: [
      { coin: 'ETH', side: 'buy', amount: '0.3', by: 0.97 },
      { coin: 'BTC', side: 'sell', amount: '0.01', by: 1.04 },
    ],
    reaches: ['a stop that covers a part of its trade', 'a short beside a long in another market', 'an order waits where a trade is open'],
  },
  'stops and targets': {
    trades: [
      {
        coin: 'BTC',
        side: 'buy',
        amount: '0.02',
        stop: ['0.02', 0.97],
        targets: [
          ['0.01', 1.02],
          ['0.01', 1.04],
        ],
      },
      { coin: 'SOL', side: 'sell', amount: '8', stop: ['8', 1.04], trail: '4' },
    ],
    waits: [{ coin: 'ETH', side: 'buy', amount: '0.3', by: 0.995, stop: 0.97, targets: [['0.3', 1.03]] }],
    reaches: [
      'two targets on one trade',
      'a trailing stop stands',
      'a stop waits for its entry',
      'a target closes a trade or a part of it',
      'a stop closes a trade',
      'a stop is moved',
      'a stop is moved while the price jumps',
    ],
  },
  'near the forced close': {
    leverage: { BTC: [40, 'isolated'], ETH: [25, 'cross'] },
    trades: [
      { coin: 'BTC', side: 'buy', amount: '0.03' },
      { coin: 'ETH', side: 'sell', amount: '0.6', stop: ['0.6', 1.02] },
    ],
    reaches: [
      'a trade near its forced close',
      'isolated and cross side by side',
      'a trade without a stop',
      'a trade is liquidated',
      'a trade is liquidated while the line is cut',
    ],
  },
  'ten trades': {
    trades: [
      { coin: 'BTC', side: 'buy', amount: '0.01', stop: ['0.01', 0.95] },
      { coin: 'ETH', side: 'sell', amount: '0.2', stop: ['0.2', 1.05] },
      { coin: 'SOL', side: 'buy', amount: '4', stop: ['2', 0.95] },
      { coin: 'XRP', side: 'buy', amount: '200', stop: ['200', 0.95] },
      { coin: 'DOGE', side: 'sell', amount: '2000' },
      { coin: 'BNB', side: 'buy', amount: '0.5', stop: ['0.5', 0.95] },
      { coin: 'ADA', side: 'sell', amount: '500', stop: ['500', 1.05] },
      { coin: 'AVAX', side: 'buy', amount: '12' },
      { coin: 'LINK', side: 'buy', amount: '15', stop: ['15', 0.95] },
      { coin: 'LTC', side: 'sell', amount: '4', stop: ['4', 1.05] },
    ],
    waits: [{ coin: 'SOL', side: 'buy', amount: '2', by: 0.97 }],
    reaches: ['ten trades at once', 'every trade is closed at once'],
  },
  'a thin book': {
    depth: { ETH: 60, SOL: 60 },
    trades: [{ coin: 'BTC', side: 'buy', amount: '0.02', stop: ['0.02', 0.96] }],
    waits: [
      { coin: 'ETH', side: 'buy', amount: '0.6', by: 1.0001, stop: 0.97 },
      { coin: 'SOL', side: 'sell', amount: '12', by: 0.9999, stop: 1.04 },
    ],
    reaches: [
      'an order is filled in part',
      'one order fills in several parts',
      'an order is cancelled after a part filled',
      'an order fills while it is being cancelled',
    ],
  },
  'one-click on': {
    // As `agreedAs` in base/at-once.ts and AGREED_PHONE in ui/desk/one-click-on.ts write it.
    oneClick: { desk: 'limit market 10000 ticket book chart', phone: 'limit 10000 hold' },
    trades: [{ coin: 'ETH', side: 'buy', amount: '0.3', stop: ['0.3', 0.95] }],
    reaches: ['an order leaves at one press', 'an order leaves at one hold, without a review'],
  },
  clean: { reaches: ['a first order from an empty account'] },
};
/** A coin that only the world trades, with much leverage and alone, so that a fall takes that trade and nothing else. */
const FALLS = { coin: 'AAVE', price: 200, amount: '3' };
/** With less than this in trading the trades a game begins with don't fill, and only their stops stay. Nothing could then be bought or sold either. */
const ENOUGH = 5000;
export const EMPTY = 'too little is left in trading to begin a game';
/** What an order is called at the exchange (`venueClientOrderId` in packages/venue-contracts). */
const named = (venueId, key) => `0x${createHash('sha256').update(`${venueId}\0${key}`).digest('hex').slice(0, 32)}`;
/** Which of two orders was placed first: the exchange counts them, and tells no time. */
export const nr = (o) => Number(/-(\d+)$/.exec(o.venueOrderId)?.[1]);
const body = async (stream) => Buffer.concat(await Array.fromAsync(stream));
/** The line ends here, and the browser never learns why. */
const gone = (res) => void (res.stream ?? res).destroy();
/** Whose a request is, by the sign-in it carries. Only read, never trusted: the service judges it. */
const signedBy = (headers) => {
  const middle = /^Bearer [^.]+\.([^.]+)\./.exec(headers.authorization ?? '')?.[1];
  return middle ? (parsed(Buffer.from(middle, 'base64url').toString())?.sub ?? null) : null;
};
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
 * what earlier ones sent and had gone by then. `people` are the two who share one browser in the mood 'two people', each with what only they may see.
 * `start` is one of STARTS. `plant` makes one thing wrong on purpose (plants.mjs).
 * `over` hears that a list which is played again has come to its end (again.ts).
 */
export async function world({
  kit,
  owner,
  jar,
  kept,
  book = {},
  people = null,
  mood = 'all',
  start = 'day',
  plant = null,
  keys = path.join(process.env.RUNNER_TEMP, 'door'),
  over = () => {},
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
  const venueId = (await exchange('/venue')).venue.id;
  const ours = createRequire(path.resolve('packages/venue-practice/package.json'));
  const { privateKeyToAccount } = ours('viem/accounts');
  const moves = money ? hearsMoves({ parse: ours('viem').parseTransaction, door: DOOR, dollar: DOLLAR }) : () => null;
  const persons = (people ?? [{ owner }]).map((one) => {
    const agent = JSON.parse(Object.entries(kept).find(([name]) => name.includes('kept-trading-key') && name.endsWith(one.id ?? ''))[1]);
    return { ...one, agent, signer: privateKeyToAccount(agent.privateKey), account: { venueId, owner: one.owner, subAccount: null } };
  });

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
    elsewhere: {},
    tooLate: 0,
    cutUntil: 0,
    /** The orders that filled bit by bit already. Each does so once, or the last part would never be ten seconds ago. */
    parted: new Set(),
    /** What becomes of each order that waits with its stop, in turn: one fills bit by bit, the next is cancelled too late, the third after a part of it filled. */
    turns: new Map(),
    /** How often somebody set out to cancel one: a page without its row gets no third time. */
    tries: {},
    /** A planted fault has just been put in: no weather until then. */
    still: 0,
    /** What the judge saw of each trade that was sent with a stop, each thing once. */
    looked: [],
    /** The markets whose trade the exchange closed while this browser heard nothing. */
    gone: [],
    prices: { ...PRICES },
    runs: now.runs + 1,
    ready: false,
    marks: [],
    /** The orders that wait when a game begins, as they were sent. */
    begun: [],
    /** Dollars that this world itself put into their wallet or took out of it, and when. */
    gave: [],
    /** The questions that were told to come back later, by how often, and the longest they were told to wait. */
    held: {},
    /** Who is signed in on this browser, since when, and how often that changed. Null: nobody. */
    in: 0,
    since: Date.now(),
    changes: 0,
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

  const me = () => persons[now.in ?? 0];
  async function direct(intent, { account, agent, signer } = me()) {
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
  const price = async (coin, to) => {
    now.prices[coin] = Number(to.toPrecision(5));
    now.marks.push({ at: Date.now(), market: `${coin}-PERP`, price: now.prices[coin] });
    await mark(coin, now.prices[coin]);
  };
  const ofAccount = async (at, { account } = me()) => (await exchange(at, { account })).value;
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

  /** What somebody owns at the exchange besides dollars, each with what one costs there now. */
  async function coinsOf(balances) {
    const own = balances.filter((b) => b.asset !== 'USDC' && Number(b.total) > 0);
    return Promise.all(
      own.map(async ({ asset, total, free }) => {
        const { bid, ask } = (await exchange('/best-prices', { symbol: `${asset}-USDC` })).value;
        return { asset, total, free, at: (Number(bid) + Number(ask)) / 2 };
      }),
    );
  }
  /** The step a size may have, by market. */
  let steps = null;
  async function stepOf(symbol) {
    steps ??= new Map((await exchange('/markets', { account: persons[0].account })).value.map((m) => [m.symbol, m.lotSize]));
    return steps.get(symbol);
  }
  async function clean(one) {
    for (let go = 0; go <= 3; go++) {
      const orders = await ofAccount('/open-orders', one);
      if (orders.length)
        await direct(
          {
            kind: 'cancel_orders',
            orders: orders.map((o) => ({ symbol: o.symbol, venueClientOrderId: o.venueClientOrderId })),
          },
          one,
        ).catch(() => {});
      const positions = await ofAccount('/positions', one);
      if (!orders.length && !positions.length) break;
      if (go === 3) throw new Error(`the account does not come clean: ${positions.length} trades and ${orders.length} orders stay`);
      for (const p of positions) {
        await direct(
          market(p.symbol, p.side === 'long' ? 'sell' : 'buy', p.size, p.markPrice, true, `world:${Date.now()}:${go}:${p.symbol}`),
          one,
        );
      }
    }
    // Coins bought in the last game are sold: kept, they would stand in every game after it. Less than the exchange takes stays, and is counted.
    for (const { asset, free, at } of await coinsOf(await ofAccount('/balances', one))) {
      const symbol = `${asset}-USDC`;
      const size = inSteps(free, await stepOf(symbol));
      if (Number(size) * at < 12) continue;
      await direct(market(symbol, 'sell', size, at, false, `world:${Date.now()}:coins:${asset}`), one);
    }
  }

  /**
   * Where a run begins (STARTS). Most faults lie in the middle of somebody's day and random presses rarely get there from an empty account, so most runs
   * begin in one.
   */
  async function day(one, { leverage = {}, depth = {}, coins = null, trades = [], waits = [], strays = [] }) {
    const key = (what) => `world:${now.runs}:${Date.now()}:${what}`;
    const near = (coin, by) => String(Number(((PRICES[coin] ?? OTHERS[coin]) * by).toPrecision(5)));
    const order = (coin, side, amount, price, clientOrderKey) => ({
      kind: 'place_order',
      symbol: `${coin}-PERP`,
      side,
      type: 'limit',
      amount,
      price,
      timeInForce: 'GTC',
      reduceOnly: false,
      clientOrderKey,
      builderFee: null,
    });
    /** A stop or a target of a trade that `side` opened: it goes the other way, and may get a tenth less than its price. */
    const exit = ({ coin, side }, entry, role, amount, by, trail = null) => ({
      ...order(coin, side === 'buy' ? 'sell' : 'buy', amount, near(coin, by * (side === 'buy' ? 0.9 : 1.1)), `${entry}:${role}:${by}`),
      type: 'market',
      timeInForce: 'IOC',
      reduceOnly: true,
      trigger: {
        price: near(coin, by),
        source: 'mark',
        role,
        ...(trail && { trail: { by: 'percent', retracement: trail } }),
      },
    });
    // What an earlier run set stays at the exchange, so each begins with its own.
    for (const coin of Object.keys(PRICES)) {
      const [x, marginMode] = leverage[coin] ?? [20, 'cross'];
      await direct({ kind: 'update_leverage', symbol: `${coin}-PERP`, leverageBps: x * 10_000, marginMode }, one);
    }
    // The second one at this browser has a trade of their own and nothing else.
    if (one === persons[1]) [coins, trades, waits] = [null, [{ coin: 'ETH', side: 'sell', amount: '0.5', stop: ['0.5', 1.06] }], []];
    // Coins they own, which belong to what the account is worth and stand behind no trade.
    if (coins) await direct(market('ETH-USDC', 'buy', coins, PRICES.ETH, false, key('coins')), one);
    for (const trade of trades) {
      const { coin, side, amount, stop, targets = [], trail } = trade;
      const entry = key(coin);
      await direct(market(`${coin}-PERP`, side, amount, near(coin, 1), false, entry), one);
      if (stop) await direct(exit(trade, entry, 'stop_loss', ...stop, trail), one);
      for (const target of targets) await direct(exit(trade, entry, 'take_profit', ...target), one);
    }
    for (const stray of strays) await direct(exit(stray, key(`${stray.coin}:stray`), 'stop_loss', ...stray.stop), one);
    for (const [coin, dollars] of Object.entries(depth))
      await exchange('/test/set-depth', { symbol: `${coin}-PERP`, dollars: String(dollars) });
    const begun = [];
    for (const wait of waits) {
      const { coin, side, amount, by, stop, targets = [] } = wait;
      const entry = key(`${coin}:waits`);
      const first = order(coin, side, amount, near(coin, by), entry);
      const exits = [
        ...(stop ? [exit(wait, entry, 'stop_loss', amount, stop)] : []),
        ...targets.map((target) => exit(wait, entry, 'take_profit', ...target)),
      ].map((o) => ({ ...o, parentClientOrderKey: entry }));
      const intent = exits.length ? { kind: 'place_orders', orders: [first, ...exits], actionKey: entry } : first;
      await direct(intent, one);
      begun.push({ intent, went: 'accepted', who: persons.indexOf(one) });
    }
    return begun;
  }
  /**
   * Their yes to one-click trading, in the browser before the desk first asks for it. The desk keeps it under a name of its own for each account, so it is put
   * there when it asks, once: whoever switches it off in a game has it off.
   */
  const atOnce = (yes) => `(() => {
    const read = Storage.prototype.getItem;
    Storage.prototype.getItem = function (name) {
      const phone = /desk:one-click-phone:/.test(name);
      if (this === localStorage && (phone || /desk:one-click:/.test(name)) && read.call(this, name) === null && !read.call(sessionStorage, 'yes ' + name)) {
        sessionStorage.setItem('yes ' + name, '1');
        localStorage.setItem(name, JSON.stringify(phone ? ${JSON.stringify(yes?.phone)} : ${JSON.stringify(yes?.desk)}));
      }
      return read.call(this, name);
    };
  })()`;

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
  const readsApart = money ? asksForOrders(owner) : null;
  let gift = 0;
  let person = null;
  let linked = false;
  const links = async () => {
    linked = true;
    try {
      const { STACK_PORTS } = await import('../scripts/local-test-facts.mjs');
      const { pgAdmin } = JSON.parse(readFileSync(path.join(kit.here.state, 'secrets.json'), 'utf8'));
      const { default: postgres } = await import(createRequire(path.resolve('packages/db/package.json')).resolve('postgres'));
      const to = (database) =>
        postgres({ host: '127.0.0.1', port: STACK_PORTS.postgres, database, username: 'local_test_admin', password: pgAdmin, max: 1 });
      const all = to('postgres');
      const names = await all`SELECT datname FROM pg_database WHERE datname LIKE 'practice_onchain_desk_%'`;
      await all.end();
      for (const { datname } of names) {
        const one = to(datname);
        await one`INSERT INTO onchain_desk.wallet_owners (wallet, person, signed_at) VALUES (${owner.toLowerCase()}, ${person}, ${Math.floor(Date.now() / 1000)}) ON CONFLICT DO NOTHING`;
        await one.end();
      }
      if (!names.length) linked = false;
      console.log(`trial: linked in ${names.length}`);
    } catch (e) {
      console.log(`trial: not linked, ${e.message}`);
      setTimeout(() => (linked = false), 5000);
    }
  };
  // Trial: the test coins are there from the first moment.
  const inOrders = async () => {
    if (!gift || (gift > 1 && Date.now() - gift > 3000)) {
      gift = Date.now();
      const body = JSON.stringify({ wallet: owner });
      fetch('http://127.0.0.1:6263/practice/money', { method: 'POST', headers: { 'content-type': 'application/json' }, body })
        .then((res) => res.ok && ((gift = 1), console.log('trial: the coins are there')))
        .catch(() => {});
    }
    if (gift === 1 && person && !linked) void links();
    return linked ? readsApart() : { dollars: 0, eth: 0 };
  };
  /** What one ETH cost in the last seconds, the newest first. With six of them there, a price the page hasn't read yet is as much as a transfer. */
  const ethLately = () => {
    const all = now.marks.filter((one) => one.market === 'ETH-PERP').reverse();
    const old = all.findIndex((one) => Date.now() - one.at > 12_000);
    return [now.prices.ETH, ...(old < 0 ? [...all.map((one) => one.price), PRICES.ETH] : all.slice(0, old + 1).map((one) => one.price))];
  };
  /** Real test dollars on the test chain, from or to whoever gave the person their first ones. */
  const dollars = (way, amount) => (book.giving = give(way, amount));
  async function give(way, amount) {
    const payer = (await transfers(owner)).find((x) => x.to === owner.toLowerCase())?.from;
    if (!payer) throw new Error('nobody ever sent this person a dollar');
    const run = now;
    worlds.add(await pays(...(way === 'arrive' ? [payer, owner] : [owner, payer]), BigInt(Math.round(amount * 1e6))));
    run.gave.push({ at: Date.now(), by: way === 'arrive' ? amount : -amount });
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
      out: departures.map(({ destination, amount, accountFee }) => {
        const fee = micro(accountFee ?? '0');
        return { way: 'out', to: destination.toLowerCase(), amount: micro(amount) + fee, fee };
      }),
      arrived: theirs.filter((x) => x.to === me).reduce((n, x) => n + x.amount, 0n),
      credited: deposits.filter((x) => x.status === 'credited').reduce((n, x) => n + micro(x.amount), 0n),
    };
  }
  async function since() {
    const [now, { base }] = [await departed(), book];
    return {
      left: [...now.left.slice(base.left), ...now.out.slice(base.out)],
      arrived: now.arrived - base.arrived,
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
  async function lands(were = []) {
    await node('evm_setIntervalMining', [BLOCKS]);
    await mined('dollars of the last run', async () => {
      const { out, in: into } = underway(await since(), owner.toLowerCase());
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
      const [before, { out, in: into }] = [now, underway(await since(), owner.toLowerCase())];
      now = await departed();
      const same = before && ['left', 'out'].every((way) => before[way].length === now[way].length) && before.arrived === now.arrived;
      return (same && !out && into === -book.put) || `still out ${out}, still in ${into + book.put}`;
    });
    moved.splice(0, moved.length, ...late(were, [...now.left.slice(book.base.left), ...now.out.slice(book.base.out)]));
    book.base = { left: now.left.length, out: now.out.length, arrived: now.arrived, credited: now.credited };
    book.put = 0n;
  }
  const plain = (units) => `${units / 1_000_000n}.${String(units % 1_000_000n).padStart(6, '0')}`;
  /** What of the person's dollars is between two places, and which of the sent ones nobody has seen leave. */
  async function onTheWay() {
    const all = await since();
    const { out, in: into } = underway(all, owner.toLowerCase());
    const sent = now.sent.filter((one) => one.way);
    return {
      moves: { sent, left: all.left },
      way: String(Number(out + into) / 1e6),
      paying: plain(unseen(sent, all.left, 'pay')),
      entering: plain(unseen(sent, all.left, 'in')),
    };
  }

  /** What only one person may see, and what only the other may: what of it the page shows is for rules.ts to say. */
  const whose = () => ({
    who: now.in,
    since: now.since,
    changes: now.changes,
    own: now.in === null ? [] : persons[now.in].marks,
    strangers: persons.filter((_one, i) => i !== now.in).flatMap((one) => one.marks),
  });
  /** An order that left with the sign-in of somebody who had gone, while the other one sat here. */
  const wrongHands = () =>
    now.sent
      .filter((one) => one.by && one.who !== null && one.by !== persons[one.who].id)
      .map((one) => ({ rule: 'actsAsWhoIsIn', what: `an order left for somebody who had signed out (${one.name.split(':').at(-1)})` }));
  /** What the app waits for, for a fault that is a wait: the questions without an answer for over two seconds, and those whose newest answer was a no. */
  const [open, refused] = [new Map(), new Map()];
  const answered = (path, status, said) => {
    if (status < 400) return void refused.delete(path);
    const { code, error, retryAfterSeconds } = said ?? {};
    const again = retryAfterSeconds ?? error?.retryAfterSeconds;
    refused.set(path, { at: Date.now(), status, code: code ?? error?.code, again });
    if (!again) return;
    const held = (now.held[path] ??= { times: 0, seconds: 0 });
    held.times++;
    held.seconds = Math.max(held.seconds, again);
  };
  const asks = () => [
    ...[...open.values()]
      .filter((one) => Date.now() - one.at > 2000)
      .map((one) => `${one.path}, no answer for ${Math.round((Date.now() - one.at) / 1000)} s`),
    ...[...refused].map(
      ([path, no]) =>
        `${path}, ${no.status} ${no.code ?? ''} ${Math.round((Date.now() - no.at) / 1000)} s ago${no.again ? `, again in ${no.again} s` : ''}`,
    ),
  ];
  /** Nobody is signed in: then there is nothing of theirs to compare. */
  const nobody = () => ({
    at: Date.now(),
    asks: asks(),
    began: now.began,
    mood,
    calmFor: calm() ? Date.now() - Math.max(now.until, now.began) : 0,
    positions: [],
    orders: [],
    free: null,
    usable: null,
    leaves: null,
    total: null,
    wallet: null,
    prices: now.prices,
    wrong: wrongHands(),
    left: 0,
    sends: now.sent.length,
    yeses: now.yes.length,
    ...whose(),
  });
  /** What the page may not have read yet of what this world did to their wallet: the newest of it, the two newest, and so on. */
  const lately = () => {
    let sum = 0;
    return now.gave
      .filter((one) => Date.now() - one.at < 24_000)
      .reverse()
      .map(({ by }) => (sum += by));
  };
  /** How many dollars this world put into their wallet in that time, and how many it took out. */
  const others = () => {
    const all = now.gave.filter((one) => Date.now() - one.at < 24_000).map(({ by }) => by);
    const sum = (way) => all.filter((by) => by * way > 0).reduce((n, by) => n + by * way, 0);
    return { came: sum(1), went: sum(-1) };
  };
  async function truth() {
    const [run, who] = [now, now.in];
    if (who === null) return nobody();
    const mine = (one) => one.who === who;
    const [positions, orders, balances, summary, own, { moves: went, ...way } = {}, apart] = await Promise.all([
      ofAccount('/positions'),
      ofAccount('/open-orders'),
      ofAccount('/balances'),
      ofAccount('/account-summary'),
      money ? wallet() : null,
      money ? onTheWay() : undefined,
      money ? inOrders() : null,
    ]);
    // The orders a game begins with can fill against a trade of theirs too.
    const entries = [...run.sent, ...run.begun];
    await reads(
      entries.filter((one) => !one.way && mine(one)),
      positions,
    );
    const against = entries
      .filter((one) => one.against)
      .map((one) => ({ id: named(venueId, main(one).clientOrderKey), stop: one.intent.orders.find(protects) }));
    /** Of such an order the exchange sets the stop under its parent, and our own service one for each part that filled, by the same price. */
    const isAgainst = (o) =>
      against.some(({ id, stop }) =>
        o.parentClientOrderId
          ? o.parentClientOrderId === id
          : o.symbol === stop.symbol && o.side === stop.side && Number(o.trigger?.price) === Number(stop.trigger.price),
      );
    // Somebody left or came while the exchange was asked: what it said is about neither.
    if (run !== now || who !== now.in) return null;
    const dollars = balances.find((b) => b.asset === 'USDC');
    const seen = {
      at: Date.now(),
      asks: asks(),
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
        mode: p.marginMode,
        liq: p.liquidationPrice?.value ?? null,
      })),
      orders: orders.map((o) => ({
        ref: o.venueOrderId,
        id: o.venueClientOrderId,
        market: o.symbol,
        nr: nr(o),
        side: o.side,
        left: o.remaining,
        price: o.trigger?.price ?? o.price,
        role: o.trigger?.role ?? null,
        state: o.trigger?.state ?? null,
        reduceOnly: o.reduceOnly,
        waits: o.waitsForEntry === true,
        parent: o.parentClientOrderId ?? null,
        against: isAgainst(o),
        whole: o.amount,
        trails: !!o.trigger?.trail,
      })),
      free: dollars?.free ?? null,
      // What a new trade may use: what the open ones make counts there, and for a coin or to leave it doesn't.
      usable: summary.free ?? null,
      // What may leave trading now. Null: the exchange can't tell.
      leaves: summary.withdrawable ?? null,
      total: dollars?.total ?? null,
      coins: (await coinsOf(balances)).reduce((sum, c) => sum + Number(c.total) * c.at, 0),
      wallet: own && { ...own, ...way, lately: lately(), others: others(), apart: { ...apart, prices: ethLately() } },
      prices: now.prices,
      guarded: turn(orders),
      /** Nobody sent an order yet that waits with its stop, or not one for each turn: the robot writes one first. */
      seeks:
        !money &&
        !people &&
        (plant ? !!(plant.loses || plant.turn) && Date.now() > now.still : now.turns.size < 3 && Date.now() - now.began < 40_000),
      /** A planted fault has taken the stop of an order that has just filled. The robot leaves it alone, until the judge has had its ten seconds. */
      rests: plant?.after === 'strip' && run.sent.some((one) => Number(one.filled) > 0 && Date.now() - one.filledAt < 14_000),
      gone: now.gone.filter((symbol) => !positions.some((p) => p.symbol === symbol)),
    };
    const judged = {
      ...seen,
      yes: now.yes.filter(mine),
      sent: now.sent.filter((one) => !one.way && mine(one)),
      elsewhere: now.elsewhere,
      marks: now.marks,
      cutUntil: now.cutUntil,
    };
    return {
      ...seen,
      // The rules that are broken if it stays as it is. Nothing counts before its time: it only says when a fault began (shorten.mjs).
      soon: [...new Set(judge({ ...judged, settles: 0 }).map((one) => one.rule))],
      wrong: [
        ...judge({
          ...judged,
          looked: ({ at, ...one }) => {
            const says = JSON.stringify(one, (_k, v) => (typeof v === 'bigint' ? String(Number(v) / 1e18) : v));
            if (run.looked.at(-1)?.says !== says) run.looked.push({ at: at - run.began, says });
          },
        }),
        ...(people ? wrongHands() : []),
        ...(went ? judgeMoves({ ...went, yes: now.yes, before: moved, owner, door: DOOR }) : []),
      ],
      left: went?.left.length ?? 0,
      sends: now.sent.length,
      yeses: now.yes.length,
      ...(people && whose()),
    };
  }

  /** The same person on another device, which this page only hears about from the exchange. */
  async function elsewhere(does, symbol) {
    const [trade] = (await ofAccount('/positions')).filter((p) => p.symbol === symbol);
    // What only adds to a trade takes no stop away.
    if (does !== 'adds') now.elsewhere[symbol] = Date.now();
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

  const SIGN_IN = '/api/identity/trpc/auth.';
  /** Asks the sign-in service as this browser would, and keeps what it gives. */
  async function signs(what, said = {}) {
    const cookie = [...jar.entries()]
      .filter(([name]) => what === 'logout' || !name.startsWith('ifc_rt '))
      .map(([, one]) => one.split(';')[0])
      .join('; ');
    const from = await ask(
      'POST',
      `${SIGN_IN}${what}`,
      { 'content-type': 'application/json', origin: kit.PUBLIC, cookie },
      JSON.stringify(said),
    );
    keep(from.headers['set-cookie']);
    await body(from);
    if (from.statusCode !== 200) throw new Error(`the sign-in service said ${from.statusCode} to ${what}`);
  }
  const comes = (who) => {
    if (now.in === who) return;
    // Everything is held anew against whoever is in now, and the page gets a moment to follow.
    Object.assign(now, { in: who, since: Date.now(), changes: now.changes + 1, until: Math.max(now.until, Date.now() + 1000) });
  };
  /** Hears in the service's own answers who is signed in on this browser. */
  function hearsSignIn(path, said, from) {
    if (!people || !path.startsWith(SIGN_IN)) return;
    const what = path.slice(SIGN_IN.length);
    if (what === 'login' && [].concat(from.headers['set-cookie'] ?? []).some((one) => /^ifc_rt=[^;]/.test(one))) {
      const who = persons.findIndex((one) => one.sign.identifier === said?.identifier);
      if (who >= 0) comes(who);
    } else if ((what === 'logout' && from.statusCode === 200) || (what === 'refresh' && from.statusCode === 401)) comes(null);
  }

  /** Somebody on the real market trades through the price of an order that waits: so much of it fills, and the market stays where it is. */
  const fills = (o, amount) => {
    const [price, buys] = [Number(o.price), o.side === 'buy'];
    return exchange('/test/trade', {
      symbol: o.symbol,
      side: buys ? 'sell' : 'buy',
      price: String(Number((price * (buys ? 0.9995 : 1.0005)).toPrecision(5))),
      amount: String(amount),
    });
  };
  /** Whether one that has ended was an order that opens, and no stop. */
  const wasEntry = async (id) => {
    const { value } = await exchange('/order-by-client-id', { account: me().account, venueClientOrderId: id }).catch(() => ({}));
    return value?.reduceOnly === false;
  };
  /**
   * What goes with the orders that a cancel names. `guards`: the stop of an entry that it names and the stop not. `bares`: where a stop that works is
   * among them, the markets whose trade is covered less afterwards than it was.
   */
  function takesWith(all, these, positions) {
    const stays = all.filter((o) => !these.includes(o));
    const works = (o) => protects(o) && !o.waitsForEntry;
    const covers = (orders, symbol) => orders.filter((o) => works(o) && o.symbol === symbol).reduce((n, o) => n + units(o.remaining), 0n);
    const isOf = (o) => (x) => x.trigger?.role === 'stop_loss' && x.waitsForEntry && x.parentClientOrderId === o.venueClientOrderId;
    return {
      guards: these.some((o) => !o.reduceOnly && stays.some(isOf(o))),
      ...(these.some(works) && {
        bares: positions
          .filter(({ symbol, size }) => {
            const [had, whole] = [covers(all, symbol), units(size)];
            return covers(stays, symbol) < (had < whole ? had : whole);
          })
          .map((p) => p.symbol),
      }),
    };
  }
  const entries = (orders) => orders.filter((o) => !o.reduceOnly && !o.trigger && /-PERP$/.test(o.symbol));
  /** The turn that a planted fault about a lost stop needs. */
  const LOSES = { 'too late': 'late', rest: 'rest' };
  /** An order that waits with its stop, and what comes next for it. Null: none waits, or it had its turn. */
  function turn(orders) {
    const { turns, parted, tries } = now;
    for (const entry of entries(orders)) {
      const id = entry.venueClientOrderId;
      if (!orders.some((o) => o.parentClientOrderId === id && o.trigger?.role === 'stop_loss')) continue;
      if (!turns.has(id))
        turns.set(id, plant?.loses ? (LOSES[plant.loses] ?? 'parts') : (plant?.turn ?? ['parts', 'late', 'rest'][turns.size % 3]));
      const ref = entry.venueOrderId;
      const does = turns.get(id);
      if (does !== 'late' && !parted.has(id)) return { does: 'parts', ref };
      if (does !== 'parts' && !(tries[ref] >= 2)) return { does, ref };
    }
    return null;
  }
  /** What covers this order goes, as if nobody had set it. Waits until it does stand. `newest`: that one alone. */
  async function loseStops(entry, newest = false) {
    const { symbol } = entry;
    const run = now;
    for (let i = 0; i < 20; i++) {
      await kit.wait(400);
      const stops = (await ofAccount('/open-orders')).filter(
        (o) => o.symbol === symbol && protects(o) && o.trigger.state === 'waiting' && !o.waitsForEntry && nr(o) > nr(entry),
      );
      if (stops.length < (newest ? 2 : 1)) continue;
      const which = newest ? stops.sort((a, b) => nr(a) - nr(b)).slice(-1) : stops;
      await direct({ kind: 'cancel_orders', orders: which.map((o) => ({ symbol, venueClientOrderId: o.venueClientOrderId })) });
      // The judge waits ten seconds. Until then the weather leaves the trade alone, or the next jump of a price would end it first.
      run.still = Date.now() + 14_000;
      return void run.looked.push({ at: Date.now() - run.began, says: `took ${which.length} of ${stops.length} stops away in ${symbol}` });
    }
    run.looked.push({ at: Date.now() - run.began, says: `no stop to take away in ${symbol}` });
  }
  /** For as long as the app may still set one itself, every stop of what had filled of a cancelled order goes again. */
  async function neverCovers(entry) {
    const { symbol } = entry;
    const run = now;
    run.still = Date.now() + 24_000;
    for (const end = Date.now() + 20_000; Date.now() < end && run === now; await kit.wait(400)) {
      const stops = (await ofAccount('/open-orders')).filter(
        (o) => o.symbol === symbol && protects(o) && !o.waitsForEntry && nr(o) > nr(entry),
      );
      if (stops.length)
        await direct({ kind: 'cancel_orders', orders: stops.map((o) => ({ symbol, venueClientOrderId: o.venueClientOrderId })) }).catch(
          () => {},
        );
    }
  }
  /** From here on the browser hears nothing: no answer, and every open stream ends. */
  const streams = new Set();
  function silence(run, ms) {
    run.sky = 'down';
    run.until = Date.now() + ms;
    for (const one of streams) one.destroy();
  }
  /** The browser is away while a price takes a trade with it, and comes back to an account without it. */
  async function whileAway(run, symbol, falls) {
    silence(run, 6000);
    try {
      await kit.wait(800);
      await falls();
      for (let i = 0; i < 12 && run === now; i++) {
        if (!(await ofAccount('/positions')).some((p) => p.symbol === symbol)) {
          run.gone.push(symbol);
          break;
        }
        await kit.wait(300);
      }
      await kit.wait(Math.max(0, run.until - Date.now()));
    } finally {
      run.sky = null;
    }
    return run.gone.includes(symbol);
  }
  /** What the exchange does by itself. Each says whether there was anything to do it to. */
  const EVENTS = {
    /** An order that waits fills by half, the price moves on, and half of the rest fills. One that has a stop comes first, as its parts need one each. */
    'fills half': async (run) => {
      const all = await ofAccount('/open-orders');
      const guarded = (o) => all.some((x) => x.parentClientOrderId === o.venueClientOrderId && x.trigger?.role === 'stop_loss');
      const ours = entries(all).filter((o) => !run.parted.has(o.venueClientOrderId));
      const [first] = ours.sort((a, b) => Number(guarded(b)) - Number(guarded(a)));
      if (!first) return false;
      run.parted.add(first.venueClientOrderId);
      const coin = first.symbol.split('-')[0];
      const away = first.side === 'buy' ? 1 : -1;
      let did = false;
      // One that is cancelled after its first part gets no second one.
      for (const part of run.turns.get(first.venueClientOrderId) === 'rest' ? [1] : [1, 2]) {
        const it = (await ofAccount('/open-orders')).find((o) => o.venueClientOrderId === first.venueClientOrderId);
        const half = it && inSteps((Number(it.remaining) / 2).toFixed(8), await stepOf(it.symbol));
        if (run !== now || !(Number(half) * Number(first.price) > 15)) break;
        // Only a coin whose price each game begins anew.
        if (PRICES[coin]) await price(coin, Number(first.price) * (1 + 0.002 * part * away));
        await fills(it, half);
        did = guarded(first) ? 'with a stop' : true;
        if (plant?.loses === `part ${part}` && guarded(first)) {
          await loseStops(first, part === 2);
          break;
        }
        await kit.wait(2500);
      }
      return did;
    },
    'stopped while away': async (run) => {
      const [orders, positions] = await Promise.all([ofAccount('/open-orders'), ofAccount('/positions')]);
      const covers = (p) => orders.find((o) => o.symbol === p.symbol && protects(o) && !o.waitsForEntry && o.remaining === p.size);
      const trade = positions.find((p) => covers(p) && PRICES[p.symbol.split('-')[0]]);
      if (!trade) return false;
      const past = Number(covers(trade).trigger.price) * (trade.side === 'long' ? 0.99 : 1.01);
      return whileAway(run, trade.symbol, () => price(trade.symbol.split('-')[0], past));
    },
    /** A trade of theirs from another device that stands on the page for some seconds before it is taken. */
    'liquidated while away': async (run) => {
      const symbol = `${FALLS.coin}-PERP`;
      if (run.gone.includes(symbol) || run.falling) return false;
      run.falling = true;
      await direct({ kind: 'update_leverage', symbol, leverageBps: 100_000, marginMode: 'isolated' });
      await direct(market(symbol, 'buy', FALLS.amount, FALLS.price, false, `world:${Date.now()}:falls`));
      await kit.wait(5000);
      if (run !== now) return false;
      return whileAway(run, symbol, () => mark(FALLS.coin, FALLS.price * 0.8));
    },
  };
  /** How much of each order that was sent with a stop has filled, by the exchange's own word, and since when. Until it has ended. */
  async function reads(sent, positions) {
    const open = sent.filter(
      (one) =>
        !one.ended &&
        one.went.startsWith('accepted') &&
        one.intent?.kind === 'place_orders' &&
        main(one) &&
        !main(one).reduceOnly &&
        one.intent.orders.some(protects),
    );
    const account = me().account;
    await Promise.all(
      open.map(async (one) => {
        const { value } = await exchange('/order-by-client-id', { account, venueClientOrderId: named(venueId, main(one).clientOrderKey) });
        if (!value) return;
        one.nr = nr(value);
        if (value.filled !== one.filled) {
          const { symbol, side } = main(one);
          // It filled while a trade the other way was open, and only made that one smaller.
          one.against ||=
            Number(value.filled) > 0 && positions.some((p) => p.symbol === symbol && (p.side === 'long') !== (side === 'buy'));
          Object.assign(one, { filled: value.filled, filledAt: Date.now() });
        }
        one.ended = !/^(open|partially_filled)$/.test(value.status);
      }),
    );
  }

  const SKIES = { slow: 6000, down: 5000, half: 6000, cut: 4000, late: 6000 };
  async function weather({ kind, coin, by, ref }) {
    if (Date.now() < now.still) return;
    now.weather.push({ at: Date.now() - now.began, kind, coin, by });
    if (kind === 'lost answer') now.lose = 1;
    else if (kind === 'never arrives') now.never = 1;
    else if (kind === 'price') {
      await price(coin, now.prices[coin] * by);
    } else if (EVENTS[kind]) {
      // These take seconds, and the robot goes on meanwhile. Whether there was anything to do it to is told in the report.
      const mine = now;
      const entry = mine.weather.at(-1);
      EVENTS[kind](mine)
        .then((did) => (entry.did = did))
        .catch((e) => mine === now && (entry.did = kit.why(e).slice(0, 120)));
    } else if (kind === 'cancel too late') {
      now.tooLate = 1;
      if (ref) now.tries[ref] = (now.tries[ref] ?? 0) + 1;
    } else if (kind === 'cancels the rest') {
      now.tries[ref] = (now.tries[ref] ?? 0) + 1;
    } else if (kind === 'slow chain') {
      // No block for a while: what was sent is on its way for so long.
      await node('evm_setIntervalMining', [3600]);
      const mine = now;
      setTimeout(() => mine === now && node('evm_setIntervalMining', [BLOCKS]).catch((e) => failed.push(kit.why(e))), 30_000).unref();
    } else if (kind === 'sign-in ends') await signs('logout');
    else if (kind.startsWith('dollars ')) await dollars(kind.slice(8), by);
    else if (kind.startsWith('elsewhere ')) await elsewhere(kind.slice(10), `${coin}-PERP`);
    else if (kind === 'thin book') await exchange('/test/set-depth', { symbol: `${coin}-PERP`, dollars: String(by) });
    else if (SKIES[kind]) {
      now.sky = kind;
      now.until = Date.now() + SKIES[kind];
      if (kind === 'cut') {
        now.cutUntil = now.until + 1000;
        await exchange('/test/cut-line', { seconds: 4 });
      }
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
    inNameOf: async (one) => {
      now.sent.push({ ...one, at: Date.now(), name: `${one.name}-again`, by: persons.find((other) => other.id !== one.by)?.id });
    },
    /** As if the browser had sent a close that could also open the other way. */
    opensToo: async (one) => {
      if (one.intent?.kind === 'place_order' && one.intent.reduceOnly) one.intent = { ...one.intent, reduceOnly: false };
    },
    strip: async () => {
      await kit.wait(300);
      const run = now;
      const stops = (await ofAccount('/open-orders')).filter((o) => o.trigger?.role === 'stop_loss');
      if (!stops.length) return;
      await direct({ kind: 'cancel_orders', orders: stops.map((o) => ({ symbol: o.symbol, venueClientOrderId: o.venueClientOrderId })) });
      // As in `loseStops`: a price that jumps past where the stop stood would excuse the trade.
      run.still = Date.now() + 14_000;
    },
  };

  /** What a planted fault does right before an order leaves, past the browser or in its name. */
  const FIRST = {
    /** The old side of a reversal is still open when the other one leaves. */
    reopens: async (intent) => {
      const o = intent && main({ intent });
      const yes = now.yes.at(-1);
      if (!o || o.reduceOnly || !yes || !turnsAround(yes)) return;
      const coin = o.symbol.split('-')[0];
      await direct(market(o.symbol, o.side === 'buy' ? 'sell' : 'buy', o.amount, now.prices[coin], false, `world:${Date.now()}:reopens`));
    },
    /** The old stop goes before the new one stands. */
    bares: async (intent, who) => {
      const id = intent?.kind === 'protect' && intent.venueClientOrderId;
      const all = id ? await ofAccount('/open-orders') : [];
      const old = all.filter((o) => o.venueClientOrderId === id && protects(o));
      if (!old.length) return;
      const cancels = { kind: 'cancel_orders', orders: old.map((o) => ({ symbol: o.symbol, venueClientOrderId: o.venueClientOrderId })) };
      const notes = takesWith(all, old, await ofAccount('/positions'));
      await direct(cancels);
      now.sent.push({ at: Date.now(), name: `bares:${Date.now()}`, intent: cancels, went: 'accepted', who, stops: true, ...notes });
    },
  };

  const begin = async (room) => {
    const were = [...moved, ...now.sent.filter((one) => one.way)];
    now = fresh();
    refused.clear();
    for (const coin of Object.keys(PRICES)) await exchange('/test/set-depth', { symbol: `${coin}-PERP`, dollars: '50000' });
    // Whoever left takes their sign-in with them, so the first one signs in anew.
    await Promise.all([...persons.map(clean), money && lands(were), people && signs('login', people[0].sign)]);
    for (const [coin, price] of [...Object.entries(PRICES), [FALLS.coin, FALLS.price]]) await mark(coin, price);
    // A game can take all of it out with a yes of its own, and no game after it gets it back.
    for (const one of persons) {
      const { equity } = await ofAccount('/account-summary', one);
      if (Number(equity) >= ENOUGH) continue;
      over();
      throw new Error(`${EMPTY}: ${equity}`);
    }
    const begun = [];
    for (const one of persons) begun.push(...(await day(one, { ...STARTS[start], strays: plant?.strays })));
    now = { ...fresh(), runs: now.runs, ready: true, begun };
    return {
      cookies: [...jar.values()],
      page: `<!doctype html><title>begin</title><script>
      localStorage.clear(); sessionStorage.clear();
      if (${!!people}) sessionStorage.setItem('two people', '1');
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
    if (at.pathname === '/__world/who') return json({ ...persons[Number(at.searchParams.get('i'))]?.sign, changes: now.changes });
    if (at.pathname === '/__world/plant.js') return res.writeHead(200, { 'content-type': 'text/javascript' }).end(plant?.page ?? '');
    if (at.pathname === '/__world/start.js')
      return res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-store' }).end(atOnce(STARTS[start].oneClick));
    const said = parsed((await body(req)).toString());
    if (at.pathname === '/__world/yes') now.yes.push({ ...said, at: Date.now(), who: now.in });
    else if (at.pathname === '/__world/weather') await weather(said);
    else if (at.pathname === '/__world/over') over();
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
    person = signedBy(req.headers) ?? person;
    try {
      const at = new URL(req.url, kit.PUBLIC);
      if (at.pathname.startsWith('/__world/')) return await answers(req, res, at);
      const mine = now;
      const protects = req.method === 'POST' && at.pathname.startsWith('/api/v1/venue/protections');
      // Whoever pressed it did so before it came here, however long it then lies in bad weather.
      const who = now.in;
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
        if (plant?.first && !move && !mine.sent.some((one) => one.name === said.actionKey))
          await FIRST[plant.first](intents.get(said.actionKey)?.intent ?? null, who).catch((e) => console.log(`world: ${kit.why(e)}`));
        entry = {
          at: Date.now(),
          ...(move ?? { name: said.actionKey, ...(intents.get(said.actionKey) ?? { intent: said.intent ?? null }) }),
          went: 'on its way',
          who,
          by: people && signedBy(req.headers),
        };
        if (/^cancel_order/.test(entry.intent?.kind)) {
          const all = await ofAccount('/open-orders');
          const ids = new Set(
            (entry.intent.orders ?? [entry.intent]).map((o) => o.venueClientOrderId ?? named(venueId, o.clientOrderKey ?? '')),
          );
          const these = all.filter((o) => ids.has(o.venueClientOrderId) || ids.has(o.venueOrderId));
          const known = new Set(these.flatMap((o) => [o.venueClientOrderId, o.venueOrderId]));
          // One that isn't there any more may have been a stop, unless the exchange says that it was an entry.
          const ended = await Promise.all([...ids].filter((id) => !known.has(id)).map(wasEntry));
          entry.stops = ended.includes(false) || these.some((o) => o.reduceOnly);
          Object.assign(entry, takesWith(all, these, await ofAccount('/positions')));
          const waited = entries(these);
          entry.parted = waited.find((o) => mine.turns.get(o.venueClientOrderId) === 'rest' && o.remaining !== o.amount);
          if (mine.tooLate && waited.length) {
            mine.tooLate--;
            for (const o of waited) await fills(o, o.remaining);
            await kit.wait(300);
            entry.late = waited[0];
            mine.weather.push({ at: Date.now() - mine.began, kind: 'an order filled before its cancel came' });
          }
        }
        // The cancel that ends a move of a stop: whether the new one stood by then. It excuses no bare trade, so it stays no cancel for the judge.
        if (entry.intent?.does === 'cancel') {
          const all = await ofAccount('/open-orders');
          const old = all.filter((o) => o.venueClientOrderId === entry.intent.venueClientOrderId);
          entry.bares = takesWith(all, old, await ofAccount('/positions')).bares;
        }
        // What was open in that market when an order left that may open something.
        const o = move ? null : main(entry);
        if (o && !o.reduceOnly) {
          const p = (await ofAccount('/positions')).find((one) => one.symbol === o.symbol);
          entry.had = p ? { side: p.side, size: p.size } : null;
        }
        mine.sent.push(entry);
        if (mine.never) {
          mine.never--;
          strikes(mine);
          entry.went = 'never arrived';
          return gone(res);
        }
      }
      // A page that is gone waits for nothing: taken back while the weather held it, its question would count as open for good.
      if (api && !(res.stream ?? res).destroyed) open.set(req, { path: at.pathname, at: Date.now() });
      res.on('close', () => open.delete(req));
      const headers = Object.fromEntries(Object.entries(req.headers).filter(([name]) => !name.startsWith(':') && !OF_ONE_LINE.has(name)));
      const from = await ask(req.method, req.url, { ...headers, 'accept-encoding': 'identity' }, sending);
      keep(from.headers['set-cookie']);
      hearsSignIn(at.pathname, said, from);
      // It was asked for and answered, and the answer is late: by then somebody else may sit here.
      if (api && mine.sky === 'late' && !at.pathname.startsWith(SIGN_IN)) await kit.wait(2000 + Math.random() * 3500);
      const back = Object.fromEntries(Object.entries(from.headers).filter(([name]) => !OF_ONE_LINE.has(name)));
      if (entry) {
        const whole = await body(from);
        const answer = parsed(whole.toString());
        entry.went = (move && !/venue/.test(at.pathname) ? from.statusCode === 200 : /"accepted":true/.test(whole.toString()))
          ? 'accepted'
          : answer?.outcome?.definite
            ? 'refused'
            : `HTTP ${from.statusCode}`;
        if (plant?.loses === 'too late' && entry.late) await loseStops(entry.late);
        // Beside the answer: the app sets a stop of its own only once it has it.
        if (plant?.loses === 'rest' && entry.parted && entry.went === 'accepted')
          neverCovers(entry.parted).catch((e) => console.log(`world: ${kit.why(e)}`));
        if (plant?.after && entry.went === 'accepted') await AFTER[plant.after](entry).catch((e) => console.log(`world: ${kit.why(e)}`));
        if (mine.lose) {
          mine.lose--;
          strikes(mine);
          entry.went += ', answer lost';
          return gone(res);
        }
        return void res.writeHead(from.statusCode, back).end(whole);
      }
      if (protects && from.statusCode < 400) {
        // A stop that is set or moved by itself is prepared here, and goes out under the names in this answer.
        const whole = await body(from);
        // Where the exchange can't move one, the move is an order and then a cancel: `does` says which of them this is.
        const does = /"does":"(\w+)"/.exec(whole.toString())?.[1];
        for (const [, name] of whole.toString().matchAll(/"actionKey":"([^"]+)"/g))
          intents.set(name, { intent: { kind: 'protect', ...said, ...(does && { does }) }, reviewedAt: null });
        return void res.writeHead(from.statusCode, back).end(whole);
      }
      if (/event-stream/.test(from.headers['content-type'] ?? '')) {
        open.delete(req);
        const line = { destroy: () => gone(res) };
        streams.add(line);
        res.on('close', () => streams.delete(line));
      }
      // Many questions go in one, and its 200 says nothing about any of them.
      const together = at.pathname === '/api/v1/together' && from.statusCode === 200 && !plant?.answer;
      if (api && from.statusCode < 400 && !together) answered(at.pathname, from.statusCode);
      else if (api) {
        const whole = await body(from);
        const said = parsed(whole.toString());
        if (together)
          at.searchParams
            .getAll('ask')
            .forEach((one, i) => answered(one.split('?')[0], said?.answers?.[i]?.status ?? 200, said?.answers?.[i]?.body));
        else answered(at.pathname, from.statusCode, said);
        return void res.writeHead(from.statusCode, back).end(whole);
      }
      const html = /text\/html/.test(from.headers['content-type'] ?? '');
      if (html || (plant?.answer && api && /json/.test(from.headers['content-type'] ?? ''))) {
        let text = (await body(from)).toString();
        if (html)
          text = text.replace(
            /<head[^>]*>/i,
            (head) =>
              `${head}<script src="/__world/ears.js"></script>${STARTS[start].oneClick ? '<script src="/__world/start.js"></script>' : ''}${plant?.page ? '<script src="/__world/plant.js"></script>' : ''}`,
          );
        else if (/^[[{]/.test(text)) text = JSON.stringify(plant.answer(JSON.parse(text), now.gone));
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
      streams.add(socket);
      socket.on('close', () => streams.delete(socket));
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
      looked: now.looked,
      runs: now.runs,
      held: now.held,
      failed,
      ready: now.ready,
    }),
    close: () => {
      // Each game has a world of its own. What was paid in the last seconds of this one leaves in the next, which has to know that somebody said yes to it.
      // An older one that never left excuses nothing any more.
      const all = [...moved, ...now.sent.filter((one) => one.way)];
      moved.splice(0, moved.length, ...all.filter((one) => one.at > Date.now() - 120_000));
      server.close();
    },
  };
}
