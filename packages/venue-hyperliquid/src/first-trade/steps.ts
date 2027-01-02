import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import {
  abs,
  add,
  compare,
  div,
  formatAmount,
  max,
  mul,
  mulBps,
  parseAmount,
  sub,
  ZERO,
  type Amount,
} from '@intafaced/ledger-client/money';
import {
  exitProtectsNow,
  priceStepOf,
  venueClientOrderId,
  withdrawalAssetOf,
  type PlaceUserOrderIntent,
  type PreparedVenueAction,
  type UserVenueAccount,
  type UserVenueFill,
  type UserVenueMarket,
  type VenueIntent,
  type VenueSigner,
} from '@intafaced/venue-contracts';
import { arrivesOf, CIRCLE_PERMISSION_SECONDS, circleDepositCall, circlePermission, circleRehearsalCall } from '../circle-deposit.js';
import { VenueSaidNo, type RunningVenue } from './venue.js';
import type { Chain, OwnerWallet } from './wallet.js';

export interface FirstTradePlan {
  /**
   * Names every order, deposit and withdrawal of this run. The same name again is the same orders again, never new ones. Null with real money:
   * there the release names them, so that a second trade needs two new signatures.
   */
  readonly run: string | null;
  readonly symbol: string;
  /** What the order is worth, in dollars. Half of it is still above the least the exchange takes. */
  readonly usd: Amount;
  readonly withdraw: Amount | null;
  readonly deposit: Amount | null;
  /** On the test network alone: whose account there the deposit goes to. */
  readonly rehearsalDepositTo?: string;
  readonly fee: { readonly address: string; readonly bps: Amount } | null;
  /** Left out: a name of its own. The exchange replaces a key of the same name, and takes only a few names. */
  readonly keyName?: string;
}

export interface FirstTradeDeps {
  readonly venue: RunningVenue;
  readonly owner: OwnerWallet;
  readonly chain: Chain;
  readonly plan: FirstTradePlan;
  readonly say: (line: string) => void;
  readonly clock?: () => Date;
  readonly wait?: (ms: number) => Promise<void>;
  /** For tests. Left out, a new key is made and lives only as long as this run. */
  readonly tradingKey?: `0x${string}`;
}

export class FirstTradeStopped extends Error {}

const KEY_NAME = 'first-trade';
const KEY_LASTS_MS = 60 * 60_000;
/** An order the exchange hasn't taken by then, it never takes. */
const ORDER_LANDS_MS = 30_000;
/** Its positions are this old at most when it answers, so a look this much later has seen everything that landed in time. */
const LOOK_BEHIND_MS = 2_000;
/** How far over the best price the order may fill, and how far under it the stop stands. */
const CROSSES_BPS = 100;
const STOP_BPS = 300;
const STOP_CROSSES_BPS = 1_000;
/** External: the exchange takes no order under 10 dollars. */
const LEAST_ORDER = parseAmount('10');
/** An order says until when it may land, by this computer's clock, and the exchange judges by its own. */
const CLOCK_MAY_BE_OFF_MS = 10_000;
const show = (amount: Amount): string => formatAmount(amount);
const down = (value: Amount, step: Amount): Amount => value - (value % step);
const up = (value: Amount, step: Amount): Amount => down(value + step - 1n, step);
const lower = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/**
 * One small trade from the first look to the money back in the wallet, and after each step what the exchange says about it. The same code runs on the
 * test network and on the real one: it speaks to the venue process that is running and knows of no other.
 */
export async function firstTrade(deps: FirstTradeDeps): Promise<void> {
  const entry: Entry = { went: 'unknown' };
  await steps(deps, entry).catch((error: unknown) => {
    if (entry.went === 'never') deps.say('  ok  nothing was bought: the order never went out');
    if (entry.went === 'refused') deps.say('  ok  nothing was bought: the exchange refused the order');
    if (entry.went === 'out') deps.say(`      the order went out, and there is no second one. ${LOOK_AND_CLOSE}`);
    throw error;
  });
}

/** What is known of the one order that buys. Out: it may have bought, whatever its answer was. */
interface Entry {
  went: 'unknown' | 'never' | 'out' | 'refused' | 'closed';
}
const LOOK_AND_CLOSE =
  'Look at Positions at the exchange now, and close there what is open. Then shut the lock: a new try is another day, with a new release signed by both';

async function steps(deps: FirstTradeDeps, entry: Entry): Promise<void> {
  const { venue, owner, chain, plan, say } = deps;
  const now = deps.clock ?? (() => new Date());
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const account: UserVenueAccount = { venueId: venue.venue.id, owner: owner.address.toLowerCase(), subAccount: null };
  const began = now();
  const stop = (words: string): never => {
    throw new FirstTradeStopped(words);
  };
  const until = async <T>(what: string, look: () => Promise<T | null>, seconds = 60): Promise<T> => {
    const end = now().getTime() + seconds * 1_000;
    let silent = '';
    for (;;) {
      try {
        const seen = await look();
        if (seen !== null) return seen;
        silent = '';
      } catch (error) {
        // It only looks, so a look that got no answer is made again. Nothing is sent in here.
        if (error instanceof FirstTradeStopped) throw error;
        silent = `: ${error instanceof Error ? error.message : String(error)}`;
      }
      if (now().getTime() >= end) return stop(`${what}: the exchange doesn't show it after ${seconds} seconds${silent}`);
      await wait(2_500);
    }
  };
  /** The exchange's figure beside ours. Another one ends the run. */
  const same = (what: string, ours: Amount, theirs: Amount): void => {
    if (ours !== theirs) stop(`${what}: we have ${show(ours)}, the exchange says ${show(theirs)}`);
    say(`  ok  ${what}: ${show(theirs)}`);
  };

  // 1. The lock.
  const lock = await venue.realMoney();
  if (lock.real && lock.refused !== null) return stop(`the lock is shut: ${lock.refused}`);
  if (lock.real && lock.refused === null) {
    say(`the lock is open until ${lock.endsAt}, for version ${lock.commit}`);
    say(`  ok  at most ${lock.largest} USD in one order and ${lock.largestPerDay} USD in 24 hours`);
    if (!lock.accounts.some((a) => lower(a, account.owner))) stop(`the release does not name ${account.owner}`);
    if (!lock.allows.includes('trade')) stop('the release does not allow trading');
  } else say(`${venue.venue.displayName}: no real money, so there is no lock to open`);

  const signer: VenueSigner = { role: 'owner', address: account.owner };
  const byOwner = async (intent: VenueIntent, words: string): Promise<PreparedVenueAction> => {
    const prepared = await venue.prepare(account, signer, intent);
    const signature = await owner.signAction(prepared, words);
    const send = () => sent(prepared, signature, account.owner, words);
    // No room this minute is said before anything goes out. The same signature again carries the same number, and the exchange takes a number once.
    await send().catch(async (error: unknown) => {
      if (!(error instanceof VenueSaidNo) || error.afterSeconds === null) throw error;
      await wait((error.afterSeconds + 1) * 1_000);
      await send();
    });
    return prepared;
  };
  /** True: taken. False: no answer came. Nothing is sent again; the next look at the exchange says what became of it. */
  const sent = async (
    prepared: PreparedVenueAction,
    signature: string,
    signedBy: string,
    words: string,
    refused: () => void = () => {},
  ): Promise<boolean> => {
    const outcome = await venue.submit(prepared, { digest: prepared.digest, signature, signedBy });
    if (!outcome.definite) {
      say(`  ..  ${words}: no clear answer (${outcome.reason}), so we ask the exchange and send nothing again`);
      return false;
    }
    if (!outcome.accepted) {
      refused();
      return stop(`${words}: refused: ${outcome.refusal.detail}`);
    }
    for (const leg of outcome.legs ?? [])
      if (leg.definite && !leg.accepted) say(`  !!  ${words}: a part of it was refused: ${leg.refusal.detail}`);
    return true;
  };

  if (lock.real && plan.run !== null) return stop('--name is not taken here: the lock names its one trade');
  const run = lock.real ? `${lock.commit.slice(0, 12)}-${Date.parse(lock.endsAt)}` : (plan.run ?? stop('--name is missing'));
  const entryId = venueClientOrderId(venue.venue.id, `order:first-trade:${run}:entry`).toLowerCase();
  /** Ends the run if its order went out before, or may have: the lock counts it before it goes, and keeps that on the disk. */
  const neverBefore = async (): Promise<void> => {
    entry.went = 'unknown';
    const counted = await venue.realMoney(entryId);
    if ((await venue.orderByClientId(account, entryId)).value !== null || (counted.real && counted.counted))
      stop(`the order of ${lock.real ? 'this lock' : `the run "${run}"`} went out before, and there is no second one. ${LOOK_AND_CLOSE}`);
    entry.went = 'never';
  };
  await neverBefore();
  await clockIsRight();

  // 2. Money in.
  if (plan.deposit !== null) await deposit(plan.deposit);

  // 3. The account.
  const market = (await venue.markets(account)).value.find((m) => m.symbol === plan.symbol) ?? stop(`${plan.symbol} is not a market here`);
  const money = async (): Promise<{ readonly asset: string; readonly total: Amount; readonly free: Amount }> => {
    const held = (await venue.balances(account)).value;
    return held.find((b) => b.asset === market.marginBalance) ?? held.find((b) => b.asset === 'USDC') ?? stop('the account holds no USDC');
  };
  const position = async () => (await venue.positions(account, { fresh: true })).value.find((p) => p.symbol === plan.symbol) ?? null;
  const resting = async () => (await venue.openOrders(account)).value.filter((o) => o.symbol === plan.symbol);
  if ((await position()) !== null) stop(`there is already a position in ${plan.symbol}: this run touches nobody's trade`);
  if ((await resting()).length > 0) stop(`there are already orders in ${plan.symbol}: this run touches nobody's orders`);
  const before = await money();
  say(`the account ${account.owner}`);
  say(`  ok  ${show(before.total)} ${before.asset}, ${show(before.free)} of it free`);
  if (compare(before.free, plan.usd) < 0) stop(`the order is for ${show(plan.usd)} and only ${show(before.free)} is free`);

  // 4. Our fee.
  const { fee } = plan;
  if (fee !== null) {
    const agreed = async () => (await venue.builderFeeApproval(account, fee.address)).value;
    if (compare(await agreed(), fee.bps) < 0) {
      await byOwner(
        { kind: 'approve_builder_fee', builder: fee.address, maxFeeBps: fee.bps },
        `Allow our fee of at most ${show(fee.bps)} bps`,
      );
      await until('our fee', async () => (compare(await agreed(), fee.bps) >= 0 ? true : null));
    }
    say(`our fee is agreed`);
    say(`  ok  at most ${show(await agreed())} bps, and the order asks for ${show(fee.bps)}`);
  } else say('no fee of ours is set, so the order carries none');

  // 5. A key that can trade and never take money out. The deposit took its time, and another window may have begun meanwhile.
  await neverBefore();
  const trader = privateKeyToAccount(deps.tradingKey ?? generatePrivateKey());
  const traderAddress = trader.address.toLowerCase();
  let mayLandUntil: number | null = null;
  const byTrader = async (intent: VenueIntent, words: string, buys: Entry | null = null): Promise<void> => {
    const landBy = new Date(now().getTime() + ORDER_LANDS_MS);
    const prepared = await venue.prepare(account, { role: 'agent', address: traderAddress }, intent, landBy);
    const signature = await trader.sign({ hash: `0x${prepared.digest.replace(/^0x/, '')}` });
    if (buys !== null) {
      buys.went = 'out';
      say('the order goes out now');
    }
    const answered = await sent(prepared, signature, traderAddress, words, () => {
      if (buys !== null) buys.went = 'refused';
    });
    if (!answered) mayLandUntil = landBy.getTime();
  };
  const keyStands = async () => (await venue.agents(account, true)).value.some((a) => lower(a.address, traderAddress));
  await byOwner(
    {
      kind: 'approve_agent',
      agentAddress: traderAddress,
      agentName: plan.keyName ?? KEY_NAME,
      validUntil: new Date(now().getTime() + KEY_LASTS_MS),
    },
    'Allow a key that can trade for one hour and can never take money out',
  );
  await until('the trading key', async () => ((await keyStands()) ? true : null));
  say('a trading key for one hour');
  say(`  ok  ${traderAddress} is listed at the exchange`);

  // Whatever the owner has set stays as it is. Only an account that never set any gets one, because nothing opens without it.
  if ((await venue.leverage(account, plan.symbol, { fresh: true })).value === null)
    await byTrader({ kind: 'update_leverage', symbol: plan.symbol, leverageBps: 50_000, marginMode: 'isolated' }, 'leverage of 5x');

  const names = ['entry', 'stop_loss', 'half', 'rest'] as const;
  const keyOf = (name: (typeof names)[number]) => `order:first-trade:${run}:${name}`;
  const ids = new Map(names.map((name) => [venueClientOrderId(venue.venue.id, keyOf(name)).toLowerCase(), name]));
  const fillsOf = async (name?: (typeof names)[number]): Promise<readonly UserVenueFill[]> =>
    (await venue.fills(account, new Date(began.getTime() - 60_000))).value.filter((f) => {
      const whose = ids.get(f.venueClientOrderId?.toLowerCase() ?? '');
      return whose !== undefined && (name === undefined || whose === name);
    });
  const sum = (fills: readonly UserVenueFill[], of: (f: UserVenueFill) => Amount) => fills.reduce((all, f) => add(all, of(f)), ZERO);
  const size = (await sizedFor(market, plan.usd)) ?? stop(`${show(plan.usd)} USD is too little for two parts in ${plan.symbol}`);
  const feeOf = fee === null ? null : { builder: fee.address, feeBps: fee.bps };
  const order = (name: (typeof names)[number], extra: Partial<PlaceUserOrderIntent>): PlaceUserOrderIntent => ({
    kind: 'place_order',
    symbol: plan.symbol,
    side: 'sell',
    type: 'market',
    timeInForce: 'IOC',
    amount: size.whole,
    price: size.bid,
    reduceOnly: true,
    clientOrderKey: keyOf(name),
    builderFee: feeOf,
    ...extra,
  });
  const close = async (name: 'half' | 'rest', amount: Amount, words: string) => {
    const { bid } = await best(market);
    await byTrader(order(name, { amount, price: worse(market, bid, CROSSES_BPS) }), words);
  };
  /** What the exchange lists for one of our orders, once it is all there. */
  const filled = async (name: (typeof names)[number], amount: Amount, words: string, done: string): Promise<void> => {
    const fills = await until(words, async () => {
      const seen = await fillsOf(name);
      if (
        compare(
          sum(seen, (f) => f.amount),
          amount,
        ) >= 0
      )
        return seen;
      const at = (await venue.orderByClientId(account, venueClientOrderId(venue.venue.id, keyOf(name)))).value;
      if (at !== null && (at.status === 'canceled' || at.status === 'rejected' || at.status === 'expired'))
        return stop(`${words}: the exchange filled ${show(at.filled)} of ${show(amount)} and ended it (${at.status})`);
      return null;
    });
    say(done);
    same(
      `${words}, size`,
      amount,
      sum(fills, (f) => f.amount),
    );
    const worth = sum(fills, (f) => mul(f.amount, f.price));
    say(
      `      worth ${show(worth)} USDC; the exchange's fee ${show(sum(fills, (f) => f.venueFee))}, ours ${show(sum(fills, (f) => f.builderFee))}`,
    );
    if (fee === null) return;
    const off = abs(
      sub(
        sum(fills, (f) => f.builderFee),
        div(mul(worth, fee.bps), parseAmount('10000')),
      ),
    );
    // The exchange writes a fee with six decimals, for each fill.
    if (compare(off, parseAmount('0.000001') * BigInt(fills.length)) > 0)
      stop(`our fee on ${words} is ${show(off)} beside ${show(fee.bps)} bps`);
    say(`  ok  our fee is ${show(fee.bps)} bps of it`);
  };
  const stands = async () => (await resting()).find((o) => ids.get(o.venueClientOrderId?.toLowerCase() ?? '') === 'stop_loss') ?? null;

  let flat = true;
  try {
    // 6. In, with the stop in the same signature.
    flat = false;
    await byTrader(
      {
        kind: 'place_orders',
        actionKey: `order:first-trade:${run}`,
        orders: [
          order('entry', { side: 'buy', reduceOnly: false, price: size.most }),
          order('stop_loss', {
            price: size.stopWorst,
            parentClientOrderKey: keyOf('entry'),
            trigger: { role: 'stop_loss', source: 'mark', price: size.stop },
          }),
        ],
      },
      'the order',
      entry,
    );
    await filled('entry', size.whole, 'the order', `bought, with a stop at ${show(size.stop)}`);
    same('the position', size.whole, (await until('the position', position)).size);
    const guard = await until('the stop', async () => {
      const seen = await stands();
      return seen !== null && exitProtectsNow(seen) ? seen : null;
    });
    same('the stop stands at the exchange, price', size.stop, guard.trigger?.price ?? ZERO);
    same('the stop covers', size.whole, guard.amount);

    // 7. Half of it out.
    await close('half', size.half, 'half of it');
    await filled('half', size.half, 'half of it', 'sold half');
    const left = sub(size.whole, size.half);
    same(
      'the position left',
      left,
      (await until('what is left', async () => ((await position())?.size === left ? await position() : null))).size,
    );
    if ((await stands()) === null) stop('the stop is gone although half of the position is still open');
    say('  ok  the stop still stands');

    // 8. The rest, and nothing stays behind.
    await close('rest', left, 'the rest');
    await filled('rest', left, 'the rest', 'sold the rest');
    await until('nothing open', async () => ((await position()) === null ? true : null));
    flat = true;
    entry.went = 'closed';
    say('  ok  no position left');
  } finally {
    if (!flat) await wayOut();
  }
  await noOrderLeft();
  say('  ok  no order left');

  // 9. The account moved by exactly what its trades made and cost.
  const trades = await fillsOf();
  const paid = (await venue.fundingPayments(account, began)).value
    .filter((f) => f.symbol === plan.symbol)
    .reduce((all, f) => add(all, f.amount), ZERO);
  // External: the exchange works out each fill's own result from an average price it has rounded, and books what was really paid and got.
  // Nothing was open before and nothing is now, so that is what the sells brought less what the buys cost.
  const made = sum(trades, (f) => (f.side === 'sell' ? mul(f.amount, f.price) : -mul(f.amount, f.price)));
  const cost = sum(trades, (f) => add(f.venueFee, f.builderFee));
  const expected = add(sub(add(before.total, made), cost), paid);
  say(`the trade made ${show(made)} and cost ${show(cost)}${paid === ZERO ? '' : `, funding ${show(paid)}`}`);
  const after = await until('the balance', async () => {
    const seen = await money();
    return seen.total === expected ? seen : null;
  }).catch(async () => stop(`the balance: we have ${show(expected)}, the exchange says ${show((await money()).total)}`));
  same('the balance, to the last digit', expected, after.total);

  await byOwner({ kind: 'revoke_agent', agentAddress: traderAddress }, 'End the trading key');
  await until('the end of the key', async () => ((await keyStands()) ? null : true));
  say('  ok  the trading key is ended');

  // 10. Money out, into the same wallet.
  if (plan.withdraw !== null) await withdraw(plan.withdraw);
  say('done: every amount above is what the exchange says');

  /** Before anything is paid or sent. A clock that is off gets every order refused, or loses sight of a deposit that arrived. */
  async function clockIsRight(): Promise<void> {
    let off = Infinity;
    for (let looks = 0; looks < 3 && Math.abs(off) > CLOCK_MAY_BE_OFF_MS; looks += 1) {
      if (looks > 0) await wait(2_500);
      const asked = now().getTime();
      const there = (await venue.positions(account, { fresh: true })).asOf.getTime();
      const answered = now().getTime();
      off = there < asked ? asked - there : Math.min(answered - there, 0);
    }
    if (Math.abs(off) > CLOCK_MAY_BE_OFF_MS)
      stop(
        `this computer's clock is ${Math.round(Math.abs(off) / 1_000)} seconds ${off > 0 ? 'ahead of' : 'behind'} the exchange's. Nothing was sent. Put the clock right, then begin again`,
      );
  }

  async function noOrderLeft(): Promise<void> {
    const ours = (await resting()).filter((o) => ids.has(o.venueClientOrderId?.toLowerCase() ?? ''));
    if (ours.length > 0)
      await byTrader(
        {
          kind: 'cancel_orders',
          orders: ours.map((o) => ({ symbol: o.symbol, venueClientOrderId: o.venueClientOrderId ?? '' })),
        },
        'the stop, which closes nothing any more',
      ).catch((error: unknown) => say(`  ..  ${error instanceof Error ? error.message : String(error)}`));
    await until('no order left', async () => ((await resting()).length === 0 ? true : null));
  }

  /** Something went wrong with a position open: it is closed, and whoever runs this hears either that it is, or that it isn't. */
  async function wayOut(): Promise<void> {
    try {
      const open = (await position()) ?? (await landedLate());
      if (open !== null) {
        say(`  !!  stopped with ${show(open.size)} open: closing it`);
        const { bid } = await best(market);
        await byTrader(
          order('rest', { amount: open.size, price: worse(market, bid, STOP_CROSSES_BPS), clientOrderKey: `${keyOf('rest')}:way-out` }),
          'the way out',
        );
        await until('nothing open', async () => ((await position()) === null ? true : null));
      }
      await noOrderLeft();
      say('  ok  nothing is open any more');
    } catch (error) {
      say(
        `  !!  STILL OPEN or not known, look at the exchange now and close it there: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /** An order without an answer may only be late. Nothing is open once the exchange's own clock is past the last moment it could land. */
  async function landedLate() {
    if (mayLandUntil === null) return null;
    const last = mayLandUntil + LOOK_BEHIND_MS;
    say('  ..  an order got no answer: waiting until it can no longer fill');
    const { open } = await until(
      'the order without an answer',
      async () => {
        const { value, asOf } = await venue.positions(account, { fresh: true });
        const late = value.find((p) => p.symbol === plan.symbol) ?? null;
        return late !== null || asOf.getTime() > last ? { open: late } : null;
      },
      120,
    );
    return open;
  }

  async function deposit(amount: Amount): Promise<void> {
    const route = (await venue.circleDeposit()) ?? stop('nobody can say what a deposit costs now');
    const to = (plan.rehearsalDepositTo ?? account.owner).toLowerCase();
    const arrives = arrivesOf(route, amount) ?? stop(`${show(amount)} is less than the fee of ${route.circle.fee}`);
    const nowSec = Math.floor(now().getTime() / 1_000);
    const ask = {
      route,
      owner: account.owner,
      units: amount / 10n ** BigInt(18 - route.tokenDecimals),
      key: `deposit:first-trade:${run}`,
      validBeforeSec: nowSec + CIRCLE_PERMISSION_SECONDS,
    };
    const wallet = await chain.holds(route.token, account.owner);
    const signature = await owner.signPermission(
      circlePermission(ask, nowSec),
      `Let Circle take ${show(amount)} USDC from your wallet, once`,
    );
    const call = lower(to, account.owner) ? circleDepositCall(ask, signature, nowSec) : circleRehearsalCall(ask, signature, nowSec, to);
    const hash = await owner.send(call, route.chainId, `Deposit ${show(amount)} USDC`);
    const units = 10n ** BigInt(18 - route.tokenDecimals);
    if (!(await chain.mined(hash))) {
      // The coin takes each permission once. So after a lost answer and a second press the first one has paid, and this one took nothing.
      if (sub(wallet, await chain.holds(route.token, account.owner)) * units !== amount)
        return stop(
          `the deposit ${hash} failed on ${route.network} and took nothing. An earlier try may have paid: look at the account before you send another`,
        );
      say(`deposited ${show(amount)} USDC on ${route.network}: an earlier press paid, and ${hash} took nothing`);
    } else say(`deposited ${show(amount)} USDC on ${route.network} in ${hash}`);
    same('left the wallet', amount, sub(wallet, await chain.holds(route.token, account.owner)) * units);
    const landed = await until(
      'the deposit',
      async () =>
        (await venue.arrivals({ ...account, owner: to })).value.find(
          (a) => a.amount === arrives && a.arrivedAt.getTime() >= began.getTime() - CLOCK_MAY_BE_OFF_MS,
        ) ?? null,
      600,
    );
    same(`arrived in ${to}, less the fee of ${route.circle.fee}`, arrives, landed.amount);
  }

  async function withdraw(amount: Amount): Promise<void> {
    const held = await money();
    const terms = (await venue.withdrawalTerms(held.asset, account)).value;
    const wanted = (await venue.circleDeposit())?.chainId;
    const fast = terms.fast?.find((r) => r.chainId === wanted) ?? null;
    const to = fast ?? terms.arrivesOn ?? stop('the exchange names no network it pays out to');
    const networkFee = fast?.networkFee ?? (terms.networkFee.known ? terms.networkFee.value : stop('what it costs is not known'));
    const arrives = sub(amount, networkFee);
    const fees = fast === null ? ZERO : add(fast.openingFee, fast.sendFee);
    if (compare(held.free, add(amount, fees)) < 0) stop(`${show(held.free)} is free, less than ${show(amount)} and its fees`);
    const wallet = await chain.holds(to.token, account.owner);
    const prepared = await byOwner(
      {
        kind: 'withdraw',
        asset: withdrawalAssetOf(venue.venue, held.asset),
        amount,
        destination: account.owner,
        withdrawalKey: `withdraw:first-trade:${run}`,
        ...(fast === null ? {} : { route: { chainId: fast.chainId, networkFee: fast.networkFee, openingFee: fast.openingFee } }),
      },
      `Take ${show(amount)} USDC out to your own wallet`,
    );
    say(`asked for ${show(amount)} USDC out to ${to.network}, ${show(networkFee)} of it is the network's`);
    const units = 10n ** BigInt(18 - to.tokenDecimals);
    const got = await until(
      'the money in the wallet',
      async () => {
        const more = sub(await chain.holds(to.token, account.owner), wallet);
        return more > 0n ? more * units : null;
      },
      1_200,
    );
    same('arrived in the wallet', arrives, got);
    const listed = await until('the withdrawal', async () => (await venue.withdrawal(account, prepared.nonce)).value, 600);
    same('the exchange lists it with', amount, listed.amount);
    const left = sub(held.total, (await money()).total);
    if (compare(left, amount) < 0 || compare(left, add(amount, max(fees, networkFee))) > 0)
      stop(`the account went down by ${show(left)} for a withdrawal of ${show(amount)}`);
    say(`  ok  the account went down by ${show(left)}`);
  }

  async function best(of: UserVenueMarket): Promise<{ readonly bid: Amount; readonly ask: Amount }> {
    const { bid, ask } = (await venue.bestPrices(of.symbol)).value;
    return bid === null || ask === null ? stop(`${of.symbol} has no price on both sides now`) : { bid, ask };
  }

  async function sizedFor(of: UserVenueMarket, usd: Amount) {
    const { bid, ask } = await best(of);
    const whole = up(div(usd, ask, 'ceil'), of.lotSize);
    const half = down(whole / 2n, of.lotSize);
    if (half <= 0n || compare(mul(half, bid, 'floor'), LEAST_ORDER) < 0) return null;
    const stopAt = worse(of, bid, STOP_BPS);
    return {
      whole,
      half,
      bid,
      most: up(add(ask, mulBps(ask, CROSSES_BPS, 'floor')), stepAt(of, ask)),
      stop: stopAt,
      stopWorst: worse(of, stopAt, STOP_CROSSES_BPS),
    };
  }
}

export const stepAt = (market: UserVenueMarket, price: Amount): Amount =>
  parseAmount(
    priceStepOf(
      { tickSize: formatAmount(market.tickSize), priceSignificantFigures: market.priceSignificantFigures ?? null },
      formatAmount(price),
    ),
  );
/** That far under a price, on a step the exchange takes. */
export function worse(market: UserVenueMarket, price: Amount, bps: number): Amount {
  const under = sub(price, mulBps(price, bps, 'floor'));
  return down(under, stepAt(market, under));
}
