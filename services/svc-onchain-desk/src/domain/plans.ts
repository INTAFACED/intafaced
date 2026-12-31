import type { Step, WalletView } from '@intafaced/onchain-desk-contract';
import { endsWithHome, permissionStep, takenBy, wayHome } from '@intafaced/onchain-desk-contract/signed';
import { parseUnboundedAmount } from '@intafaced/money-math';
import { hexOf } from '@intafaced/feature-kit';
import { getAddress, isAddress, toHex, zeroHash, type Address, type Hex } from 'viem';
import { randomBytes } from 'node:crypto';
import type { App } from '../app.js';
import { behind, lower, type Block, type ChainEvent, type Gap, type Header } from '../chain/chain.js';
import { COW, TOKENS, type Token } from '../chain/network.js';
import type { Read } from '../chain/reports.js';
import { beforeDoubt, eventsOn, readCursor, wayUp, type Cursor } from '../chain/scanner.js';
import { ownerInUid, planAppData } from '../cow/order.js';
import {
  approve,
  balanceCheck,
  encodeRepeat,
  encodeStop,
  makeRepeat,
  makeStop,
  readTerms,
  removeManyCall,
  leastOf,
  STOP_ORDER,
  worthAt,
  fundingCall,
  homeCall,
  homeId,
  MOST_PARTS,
  planId,
  removeCall,
  revokeCall,
  scheduleId,
  startCalls,
  throughAccount,
  transferCall,
  type Call,
  type PlanParams,
} from '../cow/plan.js';
import { bookUnavailable, chainUnavailable, Refusal, stillCounting } from '../errors.js';
import { toUnits, wire } from '../money.js';
import { must } from '../must.js';
import { stopPoint } from '../stop-point.js';
import {
  committed,
  committedIn,
  heldIn,
  fetchesElsewhere,
  inUseBy,
  isOver,
  neededForPlans,
  orderViews,
  ordersOf,
  othersShown,
  planView,
  remaining,
  unmatchedTrades,
  type AccountOrders,
  type At,
  type Other,
  type Plan,
} from '../store/views.js';
import { within } from '../within.js';
import { begunOf } from './begun.js';
import { refuseWhileFrozen } from './freeze.js';
import { marketValue, pairOf } from './market.js';
import { mayBeOthers, mayTradeAt, needs, NO_LIMIT, ruledOut, termsOf } from './orders.js';
import { walletIn } from './owners.js';

/** Time for a person to look, and to send two transactions, before the first part opens. */
const HEAD_START = 600;
const LONGEST = 31_536_000;
/** CoW's own fee of 0.02% and a little for the network. A small amount needs more. */
const COW_COSTS_BPS = 10;
/** So many blocks that are not counted yet are walked for the page. When there are more, it shows only what we had read. */
const WALKED_BLOCKS = 20n;
/** Blocks that are not counted yet and are read for a decision. After a longer absence nothing is decided until we have caught up. */
const MOST_AHEAD = 100n;
const most = (a: bigint, b: bigint): bigint => (a > b ? a : b);
const day = (seconds: number): string => new Date(seconds * 1000).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';

const invalid = (message: string) => new Refusal('onchain_desk.schedule_invalid', message);

export async function walletOf(app: App, text: string): Promise<{ wallet: Address; account: Address }> {
  if (!isAddress(text, { strict: false })) throw new Refusal('onchain_desk.wallet_invalid', 'That is not a wallet address.');
  const wallet = lower(text);
  return { wallet, account: await app.chain.accountOf(wallet) };
}

/**
 * The newest block, once everything this wallet did up to it is counted. Balances and approvals are read at this very block. Approvals
 * replace each other, so an amount worked out while the last transaction is still on its way would undo part of it.
 */
export async function upToDate(
  app: App,
  { wallet, account, after = 0 }: { wallet: Address; account: Address; after?: number | undefined },
): Promise<Header> {
  const [head, cursor] = await Promise.all([app.chain.current(), readCursor(app.sql)]);
  // The customer's own node may be ahead of ours, and one of ours behind another.
  if (cursor === null || head.number < BigInt(after) || head.number < cursor.number || head.number - cursor.number > MOST_AHEAD)
    throw stillCounting();
  // The newest blocks are linked to ours and read by their hashes. If the chain changed, what was counted is about to be forgotten.
  const way = await wayUp(app, cursor, head);
  if (way === null || way.base !== cursor.number) throw stillCounting();
  if (!(await nothingIn(app, { wallet, account, read: await eventsOn(app, way.blocks) }))) throw stillCounting();
  return head;
}
/** The same for a new order. While a block could not be proven to be read, the very same order may stand in it. */
async function upToDateForNew(app: App, input: Parameters<typeof upToDate>[1]): Promise<Header> {
  const head = await upToDate(app, input);
  if ((await beforeDoubt(app.sql)) !== undefined) throw stillCounting();
  return head;
}

/**
 * Whether these blocks hold nothing of this wallet's orders. A block that may hold something and was asked only once is not known yet. `signed`: nor may
 * they hold a trade of an order that the wallet signed, or the end of one by its number.
 */
async function nothingIn(
  app: App,
  { wallet, account, read, signed = false }: { wallet: Address; account: Address; read: Read | null; signed?: boolean },
): Promise<boolean> {
  if (!read?.sure) return false;
  const { events } = read;
  const ofWallet = (e: ChainEvent) =>
    (e.kind === 'trade' && e.owner === wallet) || (e.kind === 'invalidated' && [wallet, account].includes(ownerInUid(e.uid)));
  if (signed && events.some(ofWallet)) return false;
  const own = await app.sql<{ schedule: Hex }[]>`SELECT DISTINCT schedule FROM schedules WHERE wallet = ${wallet} AND account = ${account}`;
  const mine = new Set(own.map((row) => row.schedule));
  return !events.some(
    (e) =>
      (e.kind === 'created' && e.account === account) ||
      // Anybody can name this account in an order that they pay for themselves.
      (e.kind === 'registered' && e.account === account && e.wallet === wallet) ||
      ('schedule' in e && mine.has(e.schedule)) ||
      (e.kind === 'trade' && e.owner === account),
  );
}

/**
 * Files the text that belongs to the order with CoW before anybody signs. The order carries only its hash, and without the text no
 * part of it could ever trade.
 */
async function fileAppData(app: App, hash: Hex, document: string): Promise<void> {
  await app.sql`INSERT INTO app_data (hash, document) VALUES (${hash}, ${document}) ON CONFLICT DO NOTHING`;
  stopPoint('app_data.stored');
  const filed = await app.book.registerAppData(hash, document);
  stopPoint('app_data.sent');
  if (filed.at !== 'yes') throw bookUnavailable();
  await app.sql`UPDATE app_data SET uploaded_at = now() WHERE hash = ${hash}`;
}

export const accountStep = (label: string, calls: readonly Call[]): Step => ({
  label,
  to: COW.accounts.address,
  data: throughAccount(calls),
  value: '0',
  onlyIf: null,
});

const NOT_OURS = 'These numbers make an order that this desk does not make.';
function encoded(make: () => Hex): Hex {
  try {
    return make();
  } catch {
    throw invalid(NOT_OURS);
  }
}

/**
 * The two transactions that start an order: how much may be taken, and then the order itself. In this order, because an approval that
 * no order uses does nothing, while an order without its own approval would trade on that of an earlier one, which then has none left.
 * The order is sent only while the approval is there.
 */
async function start(
  app: App,
  input: {
    wallet: Address;
    account: Address;
    sell: Token;
    total: bigint;
    label: string;
    what: string;
    now: Block;
    handler: Address;
    terms: (appData: Hex) => Hex;
  },
): Promise<{ planId: Hex; steps: Step[] }> {
  const { wallet, account, sell, total, now } = input;
  const salt = toHex(randomBytes(32));
  const schedule = scheduleId({ funder: wallet, handler: input.handler, account, salt });
  const { document, hash } = planAppData(app.settings.fee, fundingCall(schedule));
  const params: PlanParams = { handler: input.handler, salt, staticInput: encoded(() => input.terms(hash)) };
  // What we cannot read back would run without ever being shown as ours.
  if (readTerms(params, app.settings.repeatOrders) === null) throw invalid(NOT_OURS);

  const orders = await ordersOf(app, { wallet, account, block: now, at: now.hash });
  const { plans } = orders;
  const [allowed, inAccount, elsewhere] = await Promise.all([
    app.chain.allowance(sell.address, { owner: wallet, spender: COW.poller.address }, now.hash),
    app.chain.allowance(sell.address, { owner: account, spender: COW.vaultRelayer.address }, now.hash),
    fetchesElsewhere(app, wallet, account),
  ]);
  // Whoever took the account's approval away ended all its orders at once. A new one would wake them all.
  if (plans.some((p) => p.canTrade && !p.canSpend && p.sell === sell))
    throw new Refusal(
      'onchain_desk.stop_earlier_first',
      'Your order account has orders that you ended without this site. A new order would start them again. Stop them here first.',
    );
  if (orders.others.length > 0 && inAccount === 0n)
    throw new Refusal(
      'onchain_desk.stop_earlier_first',
      'Your order account has an order that was made somewhere else and cannot trade now. A new order could start it. Stop that one here first.',
    );
  const open = neededForPlans(plans, sell);
  const needed = (elsewhere ? most(allowed, open) : open) + total;
  // The account's own approval is as exact. Only what an order from elsewhere may need is left on top of it.
  const running = inUseBy(plans, sell);
  const allow = inAccount >= NO_LIMIT ? null : (orders.others.length > 0 || orders.more ? most(inAccount, running) : running) + total;
  const step = accountStep(input.label, startCalls({ params, epoch: 0n, wallet, account, sellToken: sell.address, allow }));
  if (!(await app.chain.wouldPass(wallet, hexOf(step.to), hexOf(step.data))))
    throw invalid('Your order account would refuse this. It may have been set up differently elsewhere.');
  await fileAppData(app, hash, document);

  if (allowed >= NO_LIMIT) return { planId: planId(params), steps: [step] };
  const label = `Allow CoW Protocol to take ${wire(sell, needed)} ${sell.symbol} ${input.what}`;
  const approval = permissionStep(sell.address, { wallet, spender: COW.poller.address, now: allowed, units: needed, label });
  const steps = [
    ...(allowed === needed ? [] : [approval]),
    { ...step, onlyIf: { ...must(approval.onlyIf, 'what the approval was made for'), result: toHex(needed, { size: 32 }) } },
  ];
  return { planId: planId(params), steps };
}

/** An order that leaves no room for the fees looks like protection and never trades. */
function coversFees(app: App, bps: number, what: string): void {
  const least = app.settings.fee.bps + COW_COSTS_BPS;
  if (bps < least) throw invalid(`${what} must be at least ${least / 100}%, or the fees alone would keep it from trading.`);
}

export async function draftRepeat(
  app: App,
  input: {
    wallet: Address;
    sellToken: string;
    buyToken: string;
    sellPerPart: string;
    parts: number;
    everySeconds: number;
    openForSeconds: number;
    toleranceBps: number;
    firstAt: number | null;
    leastPerPart: string | null;
    after?: number | undefined;
  },
) {
  const { repeat } = app.settings;
  if (repeat === null) throw new Refusal('onchain_desk.repeat_unavailable', 'Repeated orders are not available on this network.');
  const { wallet, account } = await walletOf(app, input.wallet);
  await refuseWhileFrozen(app, wallet);
  const pair = pairOf(input.sellToken, input.buyToken);
  const sellPerPart = toUnits(pair.sell, input.sellPerPart);
  const head = await upToDateForNew(app, { wallet, account, after: input.after });
  const now = Number(head.time);
  const firstAt = input.firstAt ?? now + HEAD_START;
  if (firstAt < now) throw invalid('The first part would be in the past.');
  if (firstAt > now + LONGEST) throw invalid('The first part may be at most a year away.');
  if (input.parts > MOST_PARTS) throw invalid(`At most ${MOST_PARTS} parts.`);
  if (input.openForSeconds > input.everySeconds) throw invalid('A part cannot stay open longer than the time to the next one.');
  if (input.openForSeconds > repeat.maxOpenFor) throw invalid(`A part may stay open for at most ${repeat.maxOpenFor} seconds.`);
  if (input.toleranceBps > repeat.maxToleranceBps) throw invalid(`The tolerance may be at most ${repeat.maxToleranceBps / 100}%.`);
  if (firstAt + input.everySeconds * input.parts > now + 10 * LONGEST) throw invalid('The order would run for more than ten years.');
  // Refuses when there is no price now, and when a part is worth less than the smallest unit.
  const market = await marketValue(app, { pair, sellUnits: sellPerPart, block: head });
  if (market === 0n) throw invalid('One part is too small to trade.');
  coversFees(app, input.toleranceBps, 'The tolerance');
  const leastPerPart = input.leastPerPart === null ? most(market / 4n, 1n) : toUnits(pair.buy, input.leastPerPart);
  const endsAt = firstAt + input.everySeconds * (input.parts - 1) + input.openForSeconds - 1;
  // What a person is promised is the price when its turn comes. Our own floor of a quarter only guards against a wrong price, and beside a real one it reads
  // like the price, so it is named to the wallet only when the person chose it.
  const promise =
    `each at Chainlink's price when its turn comes, at most ${input.toleranceBps / 100}% below it` +
    (input.leastPerPart === null ? '' : `, and never for less than ${wire(pair.buy, leastPerPart)} ${pair.buy.symbol}`);

  const total = sellPerPart * BigInt(input.parts);
  const { planId: id, steps } = await start(app, {
    wallet,
    account,
    sell: pair.sell,
    total,
    now: head,
    label: `Start the order: ${input.parts} times ${wire(pair.sell, sellPerPart)} ${pair.sell.symbol} for ${pair.buy.symbol}, ${promise}, until ${day(endsAt)}`,
    what: 'in all for your repeated and stop orders, each part when it trades',
    handler: repeat.address,
    terms: (appData) =>
      encodeRepeat(
        makeRepeat(
          {
            sell: pair.sell,
            buy: pair.buy,
            receiver: wallet,
            sellPerPart,
            leastPerPart,
            parts: input.parts,
            firstAt,
            every: input.everySeconds,
            openFor: input.openForSeconds,
            toleranceBps: input.toleranceBps,
            appData,
          },
          repeat,
        ),
      ),
  });
  const terms = termsOf(app, pair, { sells: total, atLeast: leastPerPart * BigInt(input.parts), endsAt, steps });
  return { planId: id, terms, leastPerPart: wire(pair.buy, leastPerPart), firstAt, steps };
}

export async function draftStop(
  app: App,
  input: {
    wallet: Address;
    sellToken: string;
    buyToken: string;
    sellAmount: string;
    trigger: string;
    slippageBps: number;
    validForSeconds: number;
    after?: number | undefined;
  },
) {
  if (!app.settings.stops) throw new Refusal('onchain_desk.stop_unavailable', 'Stops are not available on this network.');
  const { wallet, account } = await walletOf(app, input.wallet);
  await refuseWhileFrozen(app, wallet);
  const pair = pairOf(input.sellToken, input.buyToken);
  const { sell, buy } = pair;
  const sellAmount = toUnits(sell, input.sellAmount);
  const trigger = parseUnboundedAmount(input.trigger);
  const head = await upToDateForNew(app, { wallet, account, after: input.after });
  const market = await marketValue(app, { pair, sellUnits: sellAmount, block: head });
  const atTrigger = worthAt({ sell, buy, sellAmount, trigger });
  if (atTrigger === 0n) throw invalid('The trigger price is too low.');
  coversFees(app, input.slippageBps, 'How far below the trigger it may sell');
  if (atTrigger * 10n < market) throw invalid('The trigger is more than 90% below the price now. Check the number.');
  if (atTrigger >= market) throw invalid('The price is at or below your trigger already, so this would sell at once. Use a swap for that.');
  const leastAmount = leastOf(atTrigger, input.slippageBps);
  if (leastAmount === 0n) throw invalid('This amount is too small to trade.');
  const validTo = Number(head.time) + input.validForSeconds;
  const { planId: id, steps } = await start(app, {
    wallet,
    account,
    sell,
    total: sellAmount,
    now: head,
    label: `Place the stop: sell ${wire(sell, sellAmount)} ${sell.symbol} if one costs ${input.trigger} ${buy.symbol} or less, for at least ${wire(buy, leastAmount)} ${buy.symbol} in all, until ${day(validTo)}`,
    what: 'in all for your repeated and stop orders, each when it trades',
    handler: STOP_ORDER,
    terms: (appData) => encodeStop(makeStop({ sell, buy, receiver: wallet, sellAmount, leastAmount, trigger, validTo, appData })),
  });
  return { planId: id, terms: termsOf(app, pair, { sells: sellAmount, atLeast: leastAmount, endsAt: validTo, steps }), steps };
}

/**
 * Ends one order of this wallet. The wallet has to be named: the number of an order is public and says nothing about its owner, so a
 * stranger can agree to the same order from an account of their own.
 *
 * It moves no money. What waits in the account may belong to another order by the time the customer sends this, and CoW fetches the
 * money of an order only once. Bringing it home is a step of its own.
 */
export async function stopPlan(
  app: App,
  { id, walletText, after }: { id: string; walletText: string; after?: number | undefined },
): Promise<{ steps: Step[] }> {
  const { wallet, account } = await walletOf(app, walletText);
  const head = await upToDate(app, { wallet, account, after });
  const { plans, others: fromElsewhere, more } = await ordersOf(app, { wallet, account, block: head, at: head.hash });
  const plan = plans.find((p) => p.id === lower(id));
  const other = fromElsewhere.find((o) => o.id === lower(id));
  if (plan === undefined && other !== undefined) return stopOther(app, { wallet, account, other, head });
  if (plan === undefined)
    throw new Refusal(
      'onchain_desk.plan_not_found',
      'This wallet has no such order. A new one appears a few blocks after its transaction.',
    );
  const {
    calls,
    approvals,
    lower: lowered,
  } = await endOf(app, { wallet, account, head }, { ended: [plan], plans, others: fromElsewhere, more });
  // Nothing of it is left there once it was ended elsewhere. A transaction that does nothing would only cost its fee, and a permission is set right on
  // its own.
  const inside = calls.flat();
  return { steps: inside.length === 0 ? [] : [accountStep('Stop the order for good', [...inside, ...approvals]), ...lowered] };
}

/**
 * What it takes to end some orders of one wallet. `calls`: for each of them, through the order account. `approvals`: what that account lets CoW take
 * is lowered to what the others need, in the same transaction. `lower`: the same for the wallet itself, a transaction for each coin.
 */
export async function endOf(
  app: App,
  { wallet, account, head }: { wallet: Address; account: Address; head: Block },
  { ended, plans, others, more }: AccountOrders & { ended: readonly Plan[] },
): Promise<{ calls: Call[][]; approvals: Call[]; lower: Step[] }> {
  const elsewhere = await fetchesElsewhere(app, wallet, account);
  const calls = await Promise.all(
    ended.map(async (plan) => {
      const [agreed, schedule] = await Promise.all([
        app.chain.planAgreed(account, plan.id, head.hash),
        plan.schedule === null ? null : app.chain.schedule(plan.schedule, head.hash),
      ]);
      if (!agreed && schedule?.wallet !== wallet) return [];
      // Both by name, also when one of them is done already: the page sends nothing that leaves out a part of the order that was pressed.
      return [removeCall(plan.id), ...(schedule === null ? [] : [revokeCall(plan.params, { epoch: schedule.epoch, wallet, account })])];
    }),
  );
  const stay = plans.filter((p) => !ended.includes(p));
  const approvals: Call[] = [];
  const lowered: Step[] = [];
  for (const sell of TOKENS.filter((t) => ended.some((p) => p.sell === t))) {
    const of = ended.filter((p) => p.sell === sell);
    const [allowed, inAccount] = await Promise.all([
      app.chain.allowance(sell.address, { owner: wallet, spender: COW.poller.address }, head.hash),
      app.chain.allowance(sell.address, { owner: account, spender: COW.vaultRelayer.address }, head.hash),
    ]);
    const used = inUseBy(stay, sell);
    const left = others.length > 0 || more ? most(used, inAccount - inUseBy(of, sell)) : used;
    if (calls.flat().length > 0 && inAccount < NO_LIMIT && left < inAccount)
      approvals.push(approve(sell.address, COW.vaultRelayer.address, left));
    const needed = neededForPlans(stay, sell);
    // Only ever lower: whoever took an approval away did it for a reason.
    const target = elsewhere ? most(needed, allowed - neededForPlans(of, sell)) : needed;
    if (allowed < NO_LIMIT && target < allowed)
      lowered.push(
        permissionStep(sell.address, {
          wallet,
          spender: COW.poller.address,
          now: allowed,
          units: target,
          label: `Lower what CoW Protocol may take to ${wire(sell, target)} ${sell.symbol}`,
        }),
      );
  }
  return { calls, approvals, lower: lowered };
}

/**
 * Ends an order that this desk could not have made. What it was for and what it still needs is not known here, so nothing else is
 * touched: the approval may be for another app, and the money stays where it is.
 */
async function stopOther(
  app: App,
  { wallet, account, other, head }: { wallet: Address; account: Address; other: Other; head: Block },
): Promise<{ steps: Step[] }> {
  const label =
    other.params === null
      ? 'End all orders that your order account agreed to with one number'
      : 'End this order for good. It was made somewhere else';
  return { steps: [accountStep(label, await endOfOther(app, { wallet, account, other, head }))] };
}
export async function endOfOther(
  app: App,
  { wallet, account, other, head }: { wallet: Address; account: Address; other: Other; head: Block },
): Promise<Call[]> {
  if (other.params === null) return [removeManyCall];
  const { handler, salt } = other.params;
  const schedule = await app.chain.schedule(scheduleId({ funder: wallet, handler, account, salt }), head.hash);
  return [
    removeCall(other.id),
    ...(schedule.wallet === wallet ? [revokeCall(other.params, { epoch: schedule.epoch, wallet, account })] : []),
  ];
}

/**
 * What CoW may fetch from the wallet, against what the running orders need. An order that never came, or that ended without trading,
 * leaves too much. One whose approval was taken away has too little. What another app may need is only ever raised, or set to just that by a press of its own.
 */
function approvalOf(
  plans: readonly Plan[],
  { token, allowed, elsewhere }: { token: Token; allowed: bigint; elsewhere: boolean },
): 'right' | 'low' | 'high' | 'shared' {
  const needed = neededForPlans(plans, token);
  if (allowed < needed) return 'low';
  if (allowed === needed) return 'right';
  return elsewhere || allowed >= NO_LIMIT ? 'shared' : 'high';
}

/** What the order account lets CoW take, against what may still trade there. */
function accountApprovalOf({ plans, others, more }: AccountOrders, token: Token, allowed: bigint): 'right' | 'low' | 'high' | 'shared' {
  const needed = inUseBy(plans, token);
  if (allowed < needed) return 'low';
  if (allowed === needed) return 'right';
  return others.length > 0 || more || allowed >= NO_LIMIT ? 'shared' : 'high';
}

/**
 * Takes away what this wallet allows and none of its open orders needs, or all of it. What another app may need is left alone in the first case. In the
 * second the person has said "nothing", so nothing is what stays. Nothing goes up here: whoever wants more to be taken again reads how much, on the page.
 */
export async function setApprovals(
  app: App,
  text: string,
  { to, after }: { to: 'needed' | 'nothing'; after?: number | undefined },
): Promise<{ steps: Step[] }> {
  const { wallet, account } = await walletOf(app, text);
  const head = await upToDate(app, { wallet, account, after });
  const [orders, elsewhere, signed] = await Promise.all([
    ordersOf(app, { wallet, account, block: head, at: head.hash }),
    fetchesElsewhere(app, wallet, account),
    mayTradeAt(app, wallet, head),
  ]);
  const { plans } = orders;
  const steps: Step[] = [];
  const inAccount: Call[] = [];
  for (const token of TOKENS) {
    const [forOrders, forPlans, ofAccount] = await Promise.all([
      app.chain.allowance(token.address, { owner: wallet, spender: COW.vaultRelayer.address }, head.hash),
      app.chain.allowance(token.address, { owner: wallet, spender: COW.poller.address }, head.hash),
      app.chain.allowance(token.address, { owner: account, spender: COW.vaultRelayer.address }, head.hash),
    ]);
    const change = (
      spender: Address,
      { allowed, needed, shared, what }: { allowed: bigint; needed: bigint; shared: boolean; what: string },
    ) => {
      const target = to === 'nothing' ? 0n : needed;
      if (allowed <= target || (to === 'needed' && shared)) return;
      const label =
        target === 0n
          ? `Take away what CoW Protocol may take: ${token.symbol}, ${what}`
          : `Lower what CoW Protocol may take to ${wire(token, target)} ${token.symbol}, ${what}`;
      steps.push(permissionStep(token.address, { wallet, spender, now: allowed, units: target, label }));
    };
    const forSigned = needs(signed.open, token);
    change(COW.vaultRelayer.address, {
      allowed: forOrders,
      needed: forSigned,
      shared:
        forOrders >= NO_LIMIT ||
        (await mayBeOthers(app.sql, { wallet, token, now: head.time, cancelled: signed.cancelled, spare: forOrders - forSigned })),
      what: 'for your swap and limit orders',
    });
    const is = approvalOf(plans, { token, allowed: forPlans, elsewhere });
    change(COW.poller.address, {
      allowed: forPlans,
      needed: neededForPlans(plans, token),
      shared: is === 'shared',
      what: 'for your repeated and stop orders',
    });
    const ofOrders = accountApprovalOf(orders, token, ofAccount);
    const target = to === 'nothing' ? 0n : inUseBy(plans, token);
    if (ofAccount > target && (to === 'nothing' || ofOrders !== 'shared'))
      inAccount.push(approve(token.address, COW.vaultRelayer.address, target));
  }
  if (inAccount.length > 0)
    steps.push(
      accountStep(
        to === 'nothing'
          ? 'Take away what CoW Protocol may take from your order account. No order there can trade then, those of other apps too'
          : 'Set what CoW Protocol may take from your order account to what your running orders need',
        inAccount,
      ),
    );
  return { steps };
}

/**
 * How much of one token that waits in the account can come home: all but what was fetched for an order that can still trade it. A sale or a
 * cancelling counts once the network can't take it back. An order that its owner stopped counts at once, because the homecoming ends it once more
 * (`endsWithHome`). A running order whose next part isn't fetched yet needs nothing of it: CoW fetches that from the wallet when it trades.
 */
function homeOf(
  orders: AccountOrders,
  token: Token,
  waiting: bigint,
): { readonly home: 'nothing' | 'free' | 'order' | 'other_app'; readonly free: bigint } {
  if (waiting === 0n) return { home: 'nothing', free: 0n };
  const held = heldIn(orders.plans, token);
  if (held >= waiting) return { home: 'order', free: 0n };
  return { home: orders.others.length > 0 || orders.more ? 'other_app' : 'free', free: waiting - held };
}

/**
 * Brings home what waits in the order account and no order needs. The contract checks in the same transaction that the account still holds just as
 * much as when this was drafted, and the wallet too: if an order has fetched its money in the meantime, or traded, nothing moves. The account alone
 * wouldn't tell, once one order traded what waited and another fetched as much. And each draft counts once (`homeCall`): after another one brought
 * money home, the same amount can be the money of an order.
 *
 * An order that was ended in a block which the network can still replace would run again then, on money that has gone home. So it is ended once more in
 * the same transaction, and the one never comes without the other. The page demands just these, by the same rule.
 */
export async function withdraw(
  app: App,
  text: string,
  input: { after?: number | undefined; othersAreDone?: boolean | undefined },
): Promise<{ steps: Step[] }> {
  const { wallet, account } = await walletOf(app, text);
  const head = await upToDate(app, { wallet, account, after: input.after });
  const orders = await ordersOf(app, { wallet, account, block: head, at: head.hash });
  const waiting = await Promise.all(TOKENS.map((t) => app.chain.balance(t.address, account, head.hash)));
  const all = TOKENS.map((token, i) => {
    const units = must(waiting[i], 'a balance');
    return { token, units, ...homeOf(orders, token, units) };
  });
  const coming = all.filter((x) => x.home === 'free' || (x.home === 'other_app' && input.othersAreDone === true));
  if (coming.length === 0) {
    if (all.some((x) => x.home === 'order'))
      throw new Refusal(
        'onchain_desk.nothing_waiting',
        'An order in your order account can still trade this money. Stop it first, then bring the money home.',
      );
    if (all.some((x) => x.home === 'other_app'))
      throw new Refusal(
        'onchain_desk.other_app',
        'Your order account has an order that was made somewhere else, and it may still need this money. Stop it here, or bring the money home if you know that it is over.',
      );
    throw new Refusal('onchain_desk.nothing_waiting', 'Nothing waits in your order account.');
  }
  const check = app.settings.repeat?.address;
  const again = await Promise.all(
    coming.map(async ({ token }) => {
      const allowed = await app.chain.allowance(token.address, { owner: account, spender: COW.vaultRelayer.address }, head.hash);
      return orders.plans.filter((p) => p.sell === token && endsWithHome(planView(p, null), allowed));
    }),
  );
  const inWallet = await Promise.all(coming.map(({ token }) => app.chain.balance(token.address, wallet, head.hash)));
  const { epoch } = await app.chain.schedule(homeId(wallet, account), head.hash);
  const moves = coming.flatMap(({ token, units, free }, i) => [
    ...(check
      ? [
          balanceCheck(check, { token: token.address, account, units }),
          balanceCheck(check, { token: token.address, account: wallet, units: must(inWallet[i], 'a balance') }),
        ]
      : []),
    ...must(again[i], 'the orders that end with it').map((plan) => removeCall(plan.id)),
    transferCall(token.address, { to: wallet, units: free }),
  ]);
  const list = coming.map(({ token, free }) => `${wire(token, free)} ${token.symbol}`).join(' and ');
  return { steps: [accountStep(`Bring ${list} back to your wallet`, [homeCall({ epoch, wallet, account }), ...moves])] };
}

/** What the customer needs when this service is gone. Worked out now, because then nobody can. */
function withoutUs(wallet: Address, { plans, others }: AccountOrders, at: At): WalletView['withoutUs'] {
  // What could not be asked is ended as well. For an order that is over that changes nothing.
  const running = plans.filter((p) => p.agreed || (at === 'stored' && !p.parts.every(isOver)));
  return wayHome(
    wallet,
    [...running, ...others.filter((o) => o.params !== null)].map((o) => o.id),
  );
}

/** The order account of a wallet, as the network says it. Kept, for the time when that doesn't answer. */
async function accountOf(app: App, wallet: Address): Promise<Address> {
  const account = await app.chain.accountOf(wallet);
  await app.sql`UPDATE wallet_owners SET account = ${account} WHERE wallet = ${wallet} AND account IS NULL`;
  return account;
}

/** The same, when no node can be asked. */
export async function storedAccount(app: App, wallet: Address): Promise<Address | null> {
  const [kept] = await app.sql<{ account: Address }[]>`SELECT account FROM wallet_owners WHERE wallet = ${wallet} AND account IS NOT NULL`;
  if (kept !== undefined) return kept.account;
  const rows = await app.sql<{ account: Address; handler: Address; salt: Hex; static_input: Hex }[]>`
    SELECT p.account, p.handler, p.salt, p.static_input FROM schedules s JOIN plans p ON p.account = s.account AND p.plan = s.plan
    WHERE s.wallet = ${wallet} ORDER BY p.block_number DESC LIMIT 20`;
  // Anybody can pay for an order of somebody else's account. An order of ours pays the wallet that the account belongs to.
  const own = rows.find((row) => {
    const terms = readTerms({ handler: row.handler, salt: row.salt, staticInput: row.static_input }, app.settings.repeatOrders);
    return terms !== null && lower(terms.receiver) === wallet;
  });
  return own?.account ?? null;
}

/** Reads that the network hasn't finished and nobody waits for any more. While one is out, the same isn't asked again on top of it: that would only slow it. */
const unfinished = new Map<Address, Promise<null>>();

/**
 * What a wallet has and what waits in it. The app waits so long for an answer and then shows nothing at all, so a network that is slow must not hold up what
 * we know ourselves: the orders, each as we last read it.
 */
export async function readWallet(app: App, text: string): Promise<WalletView> {
  const wallet = walletIn(text);
  const [patience, began] = [app.settings.answersWithinMs, Date.now()];
  const got: { account: Address | null; why: Refusal | null } = { account: null, why: null };
  const live = async (): Promise<WalletView | null> => {
    const [head, cursor] = await Promise.all([app.chain.latest().catch(() => null), readCursor(app.sql)]);
    const account = await accountOf(app, wallet);
    got.account = account;
    if (cursor === null) {
      if (head === null) throw chainUnavailable(new Error('no newest block'));
      return viewAt(app, { wallet, account, head, cursor, at: head.hash, newer: null });
    }
    if (head === null || head.number - cursor.number > WALKED_BLOCKS) return null;
    // Everything is asked at one block, by its hash: the newest one if it is linked to what we have counted, and otherwise ours. A node may
    // be behind, or on another branch.
    const way = head.number >= cursor.number ? await wayUp(app, cursor, head).catch(() => null) : null;
    // We may have counted on since our position was read. Then the way is shorter, and just as good.
    const newer = way !== null && way.base >= cursor.number ? way.blocks : null;
    return viewAt(app, { wallet, account, head, cursor, at: newer ? head.hash : cursor.hash, newer });
  };
  const before = unfinished.get(wallet)?.then(() => true);
  if (before === undefined || (await within(patience, before)) !== null) {
    const now = live().catch((err: unknown) => {
      // Only what the network didn't say is no fault of ours.
      if (!(err instanceof Refusal)) throw err;
      got.why = err;
      return null;
    });
    const view = await within(Math.max(0, patience - (Date.now() - began)), now);
    if (view !== null) return view;
    const end = now.then(
      () => null,
      () => null,
    );
    unfinished.set(wallet, end);
    void end.then(() => unfinished.get(wallet) === end && unfinished.delete(wallet));
  }
  // We are far behind, or the node does not answer. An ordinary node has forgotten by now what the contracts knew at our block, so the
  // page shows what we had read, says up to when, and how to end everything without us.
  const cursor = await readCursor(app.sql);
  const known = got.account ?? (await storedAccount(app, wallet));
  if (cursor === null || known === null) throw got.why ?? chainUnavailable(new Error('the network took too long'));
  return viewAt(app, { wallet, account: known, head: cursor, cursor, at: 'stored', newer: null });
}

/** More of them than this are counted, and not each named. */
const MOST_GAPS = 3;
/**
 * What there is to say about the prices that each waiting stop goes by. The contract sells nothing while one of them is too old, however far the market
 * falls. Whoever relies on a stop has to know that, and also that it was so while they were away.
 */
async function pricesFor(
  app: App,
  { plans, time, at }: { plans: readonly Plan[]; time: bigint; at: Hex },
): Promise<(plan: Plan) => { readonly words: string; readonly old: boolean } | null> {
  const stops = plans.filter((p) => p.terms.kind === 'stop' && p.canTrade);
  const of = new Map(
    await Promise.all(
      TOKENS.filter((t) => stops.some((p) => p.sell === t || p.buy === t)).map(async (token) => {
        const fresh = (await app.chain.price(token, time, at)) !== null;
        // Only what it is now has to be known. The rest is said when somebody can tell.
        return [token, { fresh, gaps: fresh ? await app.chain.gaps(token, time, at).catch(() => null) : null }] as const;
      }),
    ),
  );
  const began = new Map(
    [...of.values()].every(({ gaps }) => !gaps?.length)
      ? []
      : await app.chain.headers(stops.map((p) => p.block)).then(
          (all) => stops.flatMap((p, i) => (all[i] ? [[p, all[i].time] as const] : [])),
          () => [],
        ),
  );
  return (plan) => {
    if (!stops.includes(plan)) return null;
    const both = [of.get(plan.sell), of.get(plan.buy)];
    if (both.some((x) => x?.fresh === false))
      return {
        old: true,
        words:
          'There is no price now that is new enough to go by, so this stop cannot sell, however far the market falls. It works again by itself with the next price.',
      };
    const since = began.get(plan);
    if (since === undefined) return null;
    // It needs both prices. So a time without the one goes on where the other is missing after it.
    const gaps: Gap[] = [];
    for (const { from, to } of both
      .flatMap((x) => x?.gaps ?? [])
      .filter((gap) => since < gap.to)
      .sort((a, b) => Number(a.from - b.from))) {
      const last = gaps.at(-1);
      if (last !== undefined && from <= last.to) gaps[gaps.length - 1] = { from: last.from, to: most(last.to, to) };
      else gaps.push({ from: most(from, since), to });
    }
    const [first, last] = [gaps[0], gaps.at(-1)];
    if (first === undefined || last === undefined) return null;
    const said = (from: bigint, to: bigint) => `from ${day(Number(from))} to ${day(Number(to))}`,
      times =
        gaps.length > MOST_GAPS ? `${gaps.length} times ${said(first.from, last.to)}` : gaps.map((g) => said(g.from, g.to)).join(' and ');
    return {
      old: false,
      words: `This stop works again. ${times.charAt(0).toUpperCase()}${times.slice(1)} there was no price new enough to go by, so it could not sell.`,
    };
  };
}

/** `newer`: the blocks after our copy up to the newest one, when that is linked to it. */
async function viewAt(
  app: App,
  {
    wallet,
    account,
    head,
    cursor,
    at,
    newer,
  }: { wallet: Address; account: Address; head: Block; cursor: Cursor | null; at: At; newer: readonly Header[] | null },
): Promise<WalletView> {
  // Everything is of one block, the time that it is as well: held against a later one, an order would be over whose trade isn't in the block that is asked.
  // The node that said what is newest may also stand still, far behind what we have counted. A part that is over must not be ahead again.
  const { number, time } = at === head.hash || cursor === null ? head : cursor;
  // Read before the orders: one that is found in such a block meanwhile is in neither.
  const known = await beforeDoubt(app.sql);
  const read = newer === null ? null : await eventsOn(app, newer).catch(() => null);
  const [accountOrders, orders, code, strays, elsewhere, fuel] = await Promise.all([
    ordersOf(app, { wallet, account, block: { number, time }, at, read }),
    orderViews(app, { wallet, now: time, at: at === head.hash ? head.hash : undefined, read }),
    at === 'stored' ? undefined : app.chain.code(account),
    unmatchedTrades(app, account),
    fetchesElsewhere(app, wallet, account),
    // no order hangs on it, so a node that can't say it doesn't cost the rest of the answer
    at === 'stored' ? null : app.chain.fuel(wallet, at).catch(() => null),
  ]);
  const { plans } = accountOrders;
  // What its owner ended on the chain, also before we counted it. One that only CoW dropped can still trade.
  const cancelled = ruledOut(
    orders.filter((o) => o.state === 'cancelled' && !o.mayStillTrade && BigInt(o.validTo) >= time).map((o) => o.uid),
    { read, now: time },
  );
  const late = at === 'stored' || behind(head) || cursor === null || head.number - cursor.number > BigInt(app.settings.confirmations);
  const balances = await Promise.all(
    (at === 'stored' ? [] : TOKENS).map(async (token) => {
      if (at === 'stored') throw new Error('nothing can be asked');
      const [mine, waiting, forOrders, forPlans, ofAccount] = await Promise.all([
        app.chain.balance(token.address, wallet, at),
        app.chain.balance(token.address, account, at),
        app.chain.allowance(token.address, { owner: wallet, spender: COW.vaultRelayer.address }, at),
        app.chain.allowance(token.address, { owner: wallet, spender: COW.poller.address }, at),
        app.chain.allowance(token.address, { owner: account, spender: COW.vaultRelayer.address }, at),
      ]);
      // Added up out of the very list that is shown, by the rule that whoever reads it goes by. Two reads could disagree about one that just ended.
      const neededOrders = must(takenBy({ orders, plans: [] }, token.address, 'orders'), 'what the signed orders need');
      const others = await mayBeOthers(app.sql, { wallet, token, now: time, cancelled, spare: forOrders - neededOrders });
      return { token, mine, waiting, forOrders, forPlans, ofAccount, neededOrders, others, neededPlans: neededForPlans(plans, token) };
    }),
  );
  // An approval is judged only when we have every order. One that was placed a moment ago is not in our copy yet, and whoever lowered the
  // approval for it would take away what it needs.
  const judged = balances.map((b) => ({
    plans: approvalOf(plans, { token: b.token, allowed: b.forPlans, elsewhere }),
    account: accountApprovalOf(accountOrders, b.token, b.ofAccount),
  }));
  const all =
    judged.every((is) => is.plans === 'right' && is.account === 'right') || (!late && (await nothingIn(app, { wallet, account, read })));
  // The blocks after our copy count as counted for this wallet where nothing of it is in them. All that was read above has to be of those very blocks, so
  // our copy may not have gone over to another branch meanwhile.
  const quiet = await nothingIn(app, { wallet, account, read, signed: true });
  const after = quiet ? await readCursor(app.sql) : null;
  const same = after !== null && [head.hash, ...(newer ?? []).flatMap((b) => [b.parent, b.hash])].includes(after.hash);
  const counted = known ?? (same ? head : cursor);
  const prices = at === 'stored' ? null : await pricesFor(app, { plans, time, at });
  const reason = (plan: Plan): string | null => {
    if (at === 'stored') {
      if (plan.unsure) return 'We cannot tell yet whether it traded. Do not place it again before we have caught up.';
      if (!plan.agreed && !plan.parts.every(isOver))
        return 'It was stopped, as far as we have read. We check that again when we have caught up.';
      return null;
    }
    if (plan.settling)
      return 'It traded, but not in a final block yet. If the network takes that back, the order goes on. You can still stop it for good.';
    if (!plan.canTrade && plan.agreed)
      return `You cancelled it on the chain, ${plan.settled ? 'so nothing more of it can trade' : 'but not in a final block yet'}. CoW can still fetch its money into your order account. Stop it here to rule that out.`;
    const ranOut = plan.parts.every(isOver) && !plan.parts.every((p) => p.state === 'cancelled');
    if (!plan.canTrade && !plan.settled && !ranOut)
      return 'You stopped it, but not in a final block yet. If the network takes that back, the order goes on.';
    if (!plan.canTrade) return null;
    const b = must(
      balances.find((x) => x.token === plan.sell),
      'the balance of what an order sells',
    );
    const again = 'Stop this order and place it again.';
    if (!plan.canSpend)
      return 'Your order account no longer lets CoW take the money, so this order cannot trade. Stop it here to end it for good.';
    if (committed(plan) > 0n && b.waiting < committedIn(plans, plan.sell))
      return `The money that was fetched for this order is no longer there, or not all of it, so it cannot trade. ${again}`;
    if (!plan.fetches)
      return 'CoW fetches no more money for this order. Whatever waits in your order account can still trade. Stop it to end it for good.';
    if (remaining(plan) === 0n) return null;
    if (b.forPlans < plan.perPart)
      return `CoW Protocol may take only ${wire(plan.sell, b.forPlans)} ${plan.sell.symbol} now, so the next part cannot trade. Set the approval right below your balances, or stop this order.`;
    if (b.mine < plan.perPart)
      return `The wallet holds only ${wire(plan.sell, b.mine)} ${plan.sell.symbol} now, so the next part cannot trade.`;
    if (b.forPlans < b.neededPlans)
      return `CoW Protocol may take ${wire(plan.sell, b.forPlans)} ${plan.sell.symbol}, and your running orders need ${wire(plan.sell, b.neededPlans)}. The last parts cannot trade. Set the approval right below your balances, or stop an order.`;
    return null;
  };
  /** An old price keeps a stop from selling whatever else is wrong with it, so it is said first and hides nothing. That it is over is no news then. */
  const note = (plan: Plan): string | null => {
    const [why, price] = [reason(plan), prices?.(plan) ?? null];
    if (price === null) return why;
    return why === null ? price.words : price.old ? `${price.words} ${why}` : why;
  };
  const notes = strays.map(
    (t) => `${t.sold} ${t.symbol} were sold from your order account by an order we cannot name. Transaction ${t.tx}.`,
  );
  if (at === 'stored')
    notes.push(
      'We are still reading what happened on the network, so your balances and approvals are not shown here. Your wallet shows them. What you need to end everything yourself is below.',
    );
  const shown = othersShown(accountOrders);
  if (accountOrders.more || shown.length < accountOrders.others.length)
    notes.push(
      'Your order account has more orders than this page can show. "End everything now" ends those too: it takes away what they need to trade.',
    );
  return {
    wallet: getAddress(wallet),
    account: getAddress(account),
    accountExists: code !== undefined || (at === 'stored' && plans.length + accountOrders.others.length > 0),
    asOf: Number(cursor?.time ?? 0n),
    countedTo: Number(counted?.number ?? 0n),
    countedHash: counted?.hash ?? zeroHash,
    late,
    ...(fuel === null ? {} : { fuel: wire({ decimals: 18 }, fuel) }),
    balances: balances.map((b, i) => {
      const { home, free } = homeOf(accountOrders, b.token, b.waiting);
      // What its orders sell comes from the same money in the wallet, whichever trades first.
      const backed = (is: 'right' | 'low' | 'high' | 'shared', needed: bigint) =>
        is === 'right' && needed > 0n && b.mine < b.neededOrders + b.neededPlans ? 'short' : is;
      const orderApproval =
        b.forOrders === b.neededOrders
          ? 'right'
          : b.forOrders < b.neededOrders
            ? 'low'
            : b.forOrders >= NO_LIMIT || b.others
              ? 'shared'
              : 'high';
      return {
        token: b.token.address,
        wallet: wire(b.token, b.mine),
        account: wire(b.token, b.waiting),
        home,
        free: wire(b.token, free),
        allowedForOrders: wire(b.token, b.forOrders),
        neededForOrders: wire(b.token, b.neededOrders),
        allowedForPlans: wire(b.token, b.forPlans),
        neededForPlans: wire(b.token, b.neededPlans),
        orderApproval: backed(orderApproval, b.neededOrders),
        allowedFromAccount: wire(b.token, b.ofAccount),
        neededFromAccount: wire(b.token, inUseBy(plans, b.token)),
        planApproval: all && judged[i] ? backed(judged[i].plans, b.neededPlans) : 'unknown',
        accountApproval: all ? (judged[i]?.account ?? 'unknown') : 'unknown',
      };
    }),
    orders,
    plans: plans.map((plan) => planView(plan, note(plan))),
    begun: await begunOf(app, wallet, {
      now: time,
      agreed: async (id) => (at === 'stored' ? null : app.chain.planAgreed(account, id, at).catch(() => null)),
    }),
    elsewhere: shown.map((o) => ({ id: o.id, handler: o.params && getAddress(o.params.handler), transaction: o.tx })),
    notes,
    withoutUs: withoutUs(wallet, accountOrders, at),
  };
}
