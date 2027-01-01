import { add, compare, div, formatAmount, mulBps, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import { venueClientOrderId, type PlaceUserOrderIntent, type UserVenueAccount, type VenueIntent } from '@intafaced/venue-contracts';
import { stepAt, worse } from './steps.js';
import type { RunningVenue } from './venue.js';
import type { OwnerWallet } from './wallet.js';

export interface StopAfterHalfDeps {
  readonly venue: RunningVenue;
  readonly owner: Pick<OwnerWallet, 'address' | 'signAction'>;
  /** Names its orders. The same name again is the same orders again. */
  readonly run: string;
  readonly symbol: string;
  /** What each half is worth, in dollars, above the least the exchange takes. */
  readonly halfUsd: Amount;
  readonly say: (line: string) => void;
  readonly wait?: (ms: number) => Promise<void>;
}

/** So close that the price is there within minutes, and far enough that the half is closed first. */
const STOP_BPS = 5;
const CROSSES_BPS = 100;
const LOOK_MS = 3_000;
const LOOKS = 80;
const show = formatAmount;

/**
 * What a stop does that is larger than what is left. Half of a trade is closed and its stop keeps its first size: when it fires, it has to sell what is
 * left and no more, or the account stands on the other side of the market. On the test network alone, with TEST money.
 * False: the price never got there in time, so it was closed by an order and nothing was seen.
 */
export async function stopAfterHalf({ venue, owner, run, symbol, halfUsd, say, ...more }: StopAfterHalfDeps): Promise<boolean> {
  const wait = more.wait ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const stop = (words: string): never => {
    throw new Error(words);
  };
  if ((await venue.realMoney()).real) stop('this looks at a stop with TEST money only');
  const account: UserVenueAccount = { venueId: venue.venue.id, owner: owner.address.toLowerCase(), subAccount: null };
  const keyOf = (name: string) => `order:stop-after-half:${run}:${name}`;
  const idOf = (name: string) => venueClientOrderId(venue.venue.id, keyOf(name)).toLowerCase();
  const position = async () => (await venue.positions(account, { fresh: true })).value.find((p) => p.symbol === symbol) ?? null;
  const resting = async () => (await venue.openOrders(account)).value.filter((o) => o.symbol === symbol);
  const until = async <T>(what: string, look: () => Promise<T | null>, looks = 20): Promise<T> => {
    for (let n = 0; n < looks; n += 1) {
      const seen = await look();
      if (seen !== null) return seen;
      await wait(LOOK_MS);
    }
    return stop(`${what}: the exchange doesn't show it`);
  };
  const send = async (intent: VenueIntent, words: string): Promise<void> => {
    const prepared = await venue.prepare(account, { role: 'owner', address: account.owner }, intent);
    const signature = await owner.signAction(prepared, words);
    const outcome = await venue.submit(prepared, { digest: prepared.digest, signature, signedBy: account.owner });
    // No clear answer: nothing is sent again, and the next look says what became of it.
    if (outcome.definite && !outcome.accepted) stop(`${words}: refused: ${outcome.refusal.detail}`);
  };
  const market = (await venue.markets(account)).value.find((m) => m.symbol === symbol) ?? stop(`${symbol} is not a market here`);
  const best = async () => {
    const { bid, ask } = (await venue.bestPrices(symbol)).value;
    return bid === null || ask === null ? stop(`${symbol} has no price on both sides now`) : { bid, ask };
  };
  const order = (name: string, extra: Partial<PlaceUserOrderIntent>): PlaceUserOrderIntent => ({
    kind: 'place_order',
    symbol,
    side: 'sell',
    type: 'market',
    timeInForce: 'IOC',
    amount: ZERO,
    price: ZERO,
    reduceOnly: true,
    clientOrderKey: keyOf(name),
    builderFee: null,
    ...extra,
  });
  const close = async (name: string, amount: Amount) =>
    await send(order(name, { amount, price: worse(market, (await best()).bid, CROSSES_BPS) }), name);

  if ((await position()) !== null || (await resting()).length > 0) stop(`there is already a trade in ${symbol}`);
  // Whatever the account has set stays. One that never set any opens nothing without it.
  if ((await venue.leverage(account, symbol, { fresh: true })).value === null)
    await send({ kind: 'update_leverage', symbol, leverageBps: 50_000, marginMode: 'isolated' }, 'leverage of 5x');
  const began = new Date(Date.now() - 60_000);
  const { bid, ask } = await best();
  const lots = div(halfUsd, ask, 'ceil') / market.lotSize + 1n;
  const half = lots * market.lotSize;
  const whole = add(half, half);
  const from = market.mark.known && compare(market.mark.value, bid) < 0 ? market.mark.value : bid;
  const trigger = worse(market, from, STOP_BPS);
  const most = add(ask, mulBps(ask, CROSSES_BPS, 'floor'));
  let ours = true;
  try {
    await send(
      {
        kind: 'place_orders',
        actionKey: keyOf('in'),
        orders: [
          order('entry', { side: 'buy', reduceOnly: false, amount: whole, price: most - (most % stepAt(market, most)) }),
          order('stop', {
            amount: whole,
            price: worse(market, trigger, CROSSES_BPS * 10),
            parentClientOrderKey: keyOf('entry'),
            trigger: { role: 'stop_loss', source: 'mark', price: trigger },
          }),
        ],
      },
      'entry',
    );
    await close('half', half);
    const exit = (await resting()).find((o) => o.venueClientOrderId?.toLowerCase() === idOf('stop')) ?? null;
    const open = await position();
    if (exit === null || open === null || open.size !== half) {
      say('  ..  half of it with its stop was never there, so nothing was seen');
      return false;
    }
    say(`half closed: ${show(open.size)} left, and its stop at ${show(trigger)} is for ${show(exit.amount)}`);
    if (!exit.reduceOnly) stop('the stop may open a trade on the other side');
    say('  ok  the stop can only close');
    if (compare(exit.remaining, open.size) < 0) stop(`the stop covers ${show(exit.remaining)} of ${show(open.size)}`);
    say('  ok  nothing that is left is without a stop');

    const fired = await until('the stop', async () => ((await position())?.size === half ? null : true), LOOKS).catch(() => false);
    if (!fired) {
      say('  ..  the price never came to the stop, so it was closed by an order and nothing was seen');
      return false;
    }
    const sold = await until('what the stop sold', async () => {
      const fills = (await venue.fills(account, began)).value.filter((f) => f.venueClientOrderId?.toLowerCase() === idOf('stop'));
      return fills.length === 0 ? null : fills.reduce((all, f) => add(all, f.amount), ZERO);
    });
    say(`the stop fired and sold ${show(sold)}`);
    if (sold !== half) stop(`${show(half)} was left, and the stop sold ${show(sold)}`);
    for (let looks = 0; looks < 3; looks += 1) {
      const after = await position();
      if (after !== null) stop(`after the stop a ${after.side} of ${show(after.size)} is open`);
      await wait(LOOK_MS);
    }
    say('  ok  nothing is open on either side');
    await until('no order left', async () => ((await resting()).length === 0 ? true : null));
    say('  ok  no order left');
    ours = false;
    return true;
  } finally {
    if (ours) {
      const open = await position();
      if (open !== null) {
        const long = open.side === 'long';
        const over = add(ask, mulBps(ask, CROSSES_BPS * 2, 'floor'));
        if (long) await close('way-out', open.size);
        else await send(order('way-out', { side: 'buy', amount: open.size, price: sub(over, over % stepAt(market, over)) }), 'way-out');
      }
      await until('nothing open', async () => ((await position()) === null && (await resting()).length === 0 ? true : null));
      say('  ok  nothing is open any more');
    }
  }
}
