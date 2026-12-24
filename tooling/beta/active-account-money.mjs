/**
 * The money half of a lived past: dollars that came in, coins bought and sold at the prices of those days, and dollars that went to the
 * person's own wallet, to Spending and to other people. Each of them is an order or a withdrawal that is signed and sent to the exchange.
 * It knows how the candles go on: a coin is bought in the days after its low. Whom money went to is given from outside; no person and
 * no address stands in here.
 */
import { createHash } from 'node:crypto';

const HOUR = 3_600_000,
  DAY = 24 * HOUR;
/** Stands for the person's own place at the payment partner until the past gets its owner. */
export const SPENDING = `0x${'5e'.repeat(20)}`;
/** Where the lived exchange takes dollars in. Nothing is ever sent there: the past has no chain. */
export const LIVED_ROUTE = {
  chainId: 84532,
  network: 'the TEST chain',
  asset: 'USDC',
  token: `0x${'d0'.repeat(20)}`,
  address: `0x${'e0'.repeat(20)}`,
  tokenDecimals: 6,
};
/** Where Spending takes a person's dollars in: the TEST partner's own rule (`crates/svc-bank/src/partner/pay_in.rs`). */
export const spendingOf = (user) => `0x${createHash('sha256').update(`INTAFACED TEST partner pay-in:${user}`).digest('hex').slice(24)}`;

/** What each coin is worth at the end, in dollars, and how it was bought: a share, and how many days after the low. */
export const COINS_HELD = [
  {
    coin: 'BTC',
    worth: 109_300,
    parts: [
      [0.4, 0.7],
      [0.35, 3.3],
      [0.25, 8.6],
    ],
  },
  {
    coin: 'ETH',
    worth: 67_860,
    parts: [
      [0.6, 0.9],
      [0.4, 6.2],
    ],
  },
  {
    coin: 'SOL',
    worth: 34_700,
    parts: [
      [0.55, 1.4],
      [0.45, 7.5],
    ],
  },
  { coin: 'LINK', worth: 11_420, parts: [[1, 2.1]] },
  { coin: 'XRP', worth: 10_400, parts: [[1, 1.8]] },
  { coin: 'SUI', worth: 5_590, parts: [[1, 4.4]] },
  { coin: 'AVAX', worth: 4_690, parts: [[1, 2.7]] },
  { coin: 'AAVE', worth: 4_380, parts: [[1, 5.3]] },
  { coin: 'ADA', worth: 3_420, parts: [[1, 3.8]] },
  { coin: 'DOGE', worth: 3_115, parts: [[1, 0.8]] },
  { coin: 'NEAR', worth: 2_650, parts: [[1, 6.9]] },
  { coin: 'UNI', worth: 2_235, parts: [[1, 2.2]] },
  { coin: 'DOT', worth: 1_995, parts: [[1, 9.4]] },
];
/** Bought and sold again: how much, and the days in which the low and then the high (or, for a loss, the low) is looked for. */
export const ROUND_TRIPS = [
  { coin: 'LINK', dollars: 9_000, buy: [0.6, 5], sell: [5.5, 14] },
  { coin: 'AAVE', dollars: 7_500, buy: [1.2, 6], sell: [6.5, 15] },
  { coin: 'NEAR', dollars: 6_000, buy: [2, 9], sell: [10, 26] },
  { coin: 'SOL', dollars: 8_000, buy: [21, 24], sell: [31, 34], lost: true },
  { coin: 'UNI', dollars: 5_000, buy: [44, 49], sell: [50, 58] },
];
/** Dollars that came in, by the day. The second one makes up what everything together needs. */
const CAME = [
  [0.4, 90_000],
  [6.3, null],
  [19.2, 45_000],
  [38.5, 30_000],
  [61.1, 20_000],
  [73.4, 15_000],
];
/** To the own wallet and to Spending, one dollar of each for the exchange. */
const TOOK = [
  [17.3, 5_001, 'wallet'],
  [33.6, 1_201, 'spending'],
  [43.2, 4_251, 'wallet'],
  [66.4, 1_201, 'spending'],
  [79.8, 5_001, 'wallet'],
];
/** One the network refused: it came back whole. */
const CAME_BACK = { before: 9.1, amount: 401 };
const ON_ITS_WAY = { before: 0.11, amount: 500, lands: 3 };

/** The moment a market was lowest or highest between two others. */
export function turnOf(past, from, to, which) {
  const list = past.sets.at(-1).list.filter((c) => c.t >= from && c.t + HOUR <= to);
  if (list.length === 0) throw new Error('no price is known of those days');
  const best = which === 'low' ? list.reduce((x, c) => (c.l < x.l ? c : x)) : list.reduce((x, c) => (c.h > x.h ? c : x));
  return best.t + HOUR;
}

/**
 * The steps for `live()`: each `{ at, run }`. `days` is how long the past is. `people`: `{ address, sent: [[days before the end, dollars]] }`.
 */
export function moneySteps({ pasts, from, until, parseAmount, formatAmount, people = [], held = COINS_HELD, trips = ROUND_TRIPS }) {
  const steps = [],
    flows = [],
    span = (until - from) / DAY / 90,
    day = (d) => from + d * span * DAY,
    a = parseAmount;
  let keys = 0;
  /** `out`: dollars that this needs, so that what comes in can cover it. */
  const at = (when, out, run) => {
    const t = Math.round(Math.min(Math.max(when, from + HOUR / 2), until - HOUR / 2));
    steps.push({ at: t, run });
    if (out) flows.push([t, out]);
  };

  const has = (venue, coin) => Number(formatAmount(venue.mine.coins.get(coin) ?? 0n));
  /** At once, on the book of that moment. What it doesn't fill is asked for again. */
  async function trade({ venue, send, showNow }, coin, side, size) {
    const past = pasts.get(coin),
      goal = has(venue, coin) + (side === 'buy' ? size : -size) * (side === 'buy' ? 1 - 0.0007 : 1),
      lot = 10 ** -past.lots;
    for (let i = 0; i < 40; i++) {
      const left = Math.abs(goal - has(venue, coin)),
        rest = past.size(left + lot * 0.01);
      showNow(coin);
      const price = Number(past.price(past.at(venue.clock().getTime())));
      if (Number(rest) === 0 || Number(rest) * price < 11) return;
      const out = await send({
        kind: 'place_order',
        symbol: `${coin}-USDC`,
        side,
        type: 'market',
        timeInForce: 'IOC',
        amount: a(rest),
        price: a(past.price(price * (side === 'buy' ? 1.02 : 0.98))),
        reduceOnly: false,
        clientOrderKey: `coin:${++keys}`,
        builderFee: null,
      });
      if (!out) throw new Error(`${coin} was not ${side === 'buy' ? 'bought' : 'sold'}`);
    }
    throw new Error(`${coin} had too little on offer`);
  }

  // ---- the coins that are still there
  for (const { coin, worth, parts } of held) {
    const past = pasts.get(coin),
      low = turnOf(past, until - 40 * span * DAY, until - 12 * span * DAY, 'low'),
      all = worth / past.at(until);
    for (const [share, after] of parts) {
      const when = low + after * span * DAY,
        size = Number(past.size(all * share));
      at(when, size * past.at(when) * 1.002, (venue, by) => trade({ venue, ...by }, coin, 'buy', size));
    }
  }
  // ---- bought and sold again
  for (const { coin, dollars, buy, sell, lost } of trips) {
    const past = pasts.get(coin),
      first = turnOf(past, day(buy[0]), day(buy[1]), lost ? 'high' : 'low'),
      second = turnOf(past, day(sell[0]), day(sell[1]), lost ? 'low' : 'high'),
      size = Number(past.size(dollars / past.at(first)));
    at(first, size * past.at(first) * 1.002, (venue, by) => trade({ venue, ...by }, coin, 'buy', size));
    at(second, -size * past.at(second) * 0.98, (venue, by) => trade({ venue, ...by }, coin, 'sell', Number(past.size(has(venue, coin)))));
  }

  // ---- dollars that left. They are taken off at once and paid a few minutes later.
  const take = (when, amount, to, outcome = 'done') => {
    at(when, amount, async (venue, { send, wallet }) => {
      const out = await send({
        kind: 'withdraw',
        asset: 'USDC',
        amount: a(String(amount)),
        destination: to === 'wallet' ? wallet.address : to === 'spending' ? SPENDING : to,
        withdrawalKey: `withdraw:${++keys}`,
      });
      if (!out) throw new Error('a withdrawal was refused');
    });
    at(when + HOUR / 6, outcome === 'failed' ? -amount : 0, (venue) => {
      for (const w of venue.pendingWithdrawals()) venue.settleWithdrawal(w.account, w.nonce, { outcome });
    });
  };
  for (const [when, amount, to] of TOOK) take(day(when), amount, to);
  take(until - CAME_BACK.before * span * DAY, CAME_BACK.amount, 'wallet', 'failed');
  for (const { address, sent } of people)
    for (const [before, amount] of sent) take(until - before * span * DAY, amount, address.toLowerCase());

  // ---- dollars that came
  const ref = (words) => `${LIVED_ROUTE.chainId}:0x${createHash('sha256').update(`${words}:${from}`).digest('hex')}:0`;
  const need = flows.reduce((x, [, out]) => x + out, 0) - CAME.reduce((x, [, amount]) => x + (amount ?? 0), 0);
  const comes = CAME.map(([when, amount]) => [Math.round(day(when)), amount ?? Math.max(1_000, Math.ceil(need / 500) * 500)]);
  let lies = 0;
  for (const [t, out] of [...flows, ...comes.map(([t, amount]) => [t, -amount])].sort((x, y) => x[0] - y[0])) {
    lies -= out;
    if (lies < -1)
      throw new Error(`on ${new Date(t).toISOString().slice(0, 10)} ${Math.ceil(-lies)} dollars are missing for what was to happen`);
  }
  comes.forEach(([t, amount], i) =>
    at(t, 0, (venue, { account }) => venue.credit(account, { asset: 'USDC', amount: a(String(amount)), ref: ref(`deposit ${i}`) })),
  );
  at(until - ON_ITS_WAY.before * DAY, 0, (venue, { account }) =>
    venue.expectDeposit(account.owner, {
      ref: ref('on its way'),
      amount: a(String(ON_ITS_WAY.amount)),
      due: new Date(until + ON_ITS_WAY.lands * DAY),
    }),
  );
  return steps.sort((x, y) => x.at - y.at);
}

/**
 * What the past sent to a person's wallet and to Spending has to lie there now, on the TEST chain. The wallet's part is written into the
 * chain as it is, because the exchange's own list already tells how it came. Spending is paid by a real transfer, which the TEST partner
 * credits by itself, and so is what one of the `people` has `paid` them. `before`: what an earlier fill put there. Gives back what lies there from this one.
 */
export async function landOnChain({ rpcUrl, token, wallet, user, withdrawals, people = [], before = null }) {
  if (!['127.0.0.1', 'localhost'].includes(new URL(rpcUrl).hostname)) throw new Error('refused: only a TEST chain on this machine');
  const rpc = async (method, params = []) => {
    const answer = await fetch(rpcUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
    const { result, error } = await answer.json();
    if (error) throw new Error(`the TEST chain refused ${method}: ${error.message}`);
    return result;
  };
  if (!/^anvil/i.test(await rpc('web3_clientVersion')) || Number(await rpc('eth_chainId')) !== LIVED_ROUTE.chainId)
    throw new Error('refused: this is not the TEST chain');
  const word = (hex) => hex.replace(/^0x/, '').toLowerCase().padStart(64, '0'),
    units = (n) => `0x${word(n.toString(16))}`;
  const holds = async (who) => BigInt(await rpc('eth_call', [{ to: token, data: `0x70a08231${word(who)}` }, 'latest']));
  const sentTo = (who) => withdrawals.filter((w) => w.status === 'done' && w.destination === who).reduce((sum, w) => sum + w.arrives, 0n);

  const chain = (await rpc('eth_getBlockByNumber', ['0x0', false])).hash,
    known = before?.chain === chain ? BigInt(before.wallet) : 0n,
    lies = await holds(wallet),
    goal = lies + sentTo(wallet) - known;
  if (goal < 0n) throw new Error('more was spent from this wallet than the past puts there');
  if (goal !== lies) {
    let slot = null;
    for (let i = 0; i < 20 && slot === null; i++) {
      const at = await rpc('web3_sha3', [`0x${word(wallet)}${word(i.toString(16))}`]),
        was = await rpc('eth_getStorageAt', [token, at, 'latest']);
      await rpc('anvil_setStorageAt', [token, at, units(goal)]);
      if ((await holds(wallet)) === goal) slot = at;
      else await rpc('anvil_setStorageAt', [token, at, `0x${word(was)}`]);
    }
    if (slot === null) throw new Error('the TEST dollar keeps its balances somewhere else');
  }
  // A little for the network's own fee, or nothing could leave the wallet again.
  if (BigInt(await rpc('eth_getBalance', [wallet, 'latest'])) < 10n ** 16n) await rpc('anvil_setBalance', [wallet, units(5n * 10n ** 16n)]);

  const pay = async (from, to, amount) => {
    await rpc('anvil_impersonateAccount', [from]);
    await rpc('anvil_setBalance', [from, units(10n ** 18n)]);
    for (const data of [`0x40c10f19${word(from)}${word(amount.toString(16))}`, `0xa9059cbb${word(to)}${word(amount.toString(16))}`])
      await rpc('eth_sendTransaction', [{ from, to: token, data }]);
    await rpc('anvil_mine', ['0xe']);
  };
  const till = spendingOf(user),
    due = sentTo(till) - (await holds(till));
  if (due > 0n) await pay(LIVED_ROUTE.address, till, due);
  if (before?.chain !== chain)
    for (const { address, paid } of people) if (paid) await pay(address.toLowerCase(), wallet, BigInt(paid) * 10n ** 6n);
  return { chain, wallet: String(sentTo(wallet)) };
}
