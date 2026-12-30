import { decodeFunctionData, parseUnits, type Address, type Hex } from 'viem';
import { NETWORK } from '../network.js';
import type { DeskView, PlanView, Step, WalletView } from '../schemas.js';
import { ACCOUNTS_ABI, COMPOSABLE_ABI, POLLER_ABI, REPEAT_ABI, TOKEN_ABI } from './abi.js';
import { hexOf, lowerHex } from './hex.js';
import { planAppData, type Fee } from './orders.js';
import {
  allowanceCall,
  approve,
  balanceCheck,
  decodeRepeat,
  decodeStop,
  encodeRepeat,
  encodeStop,
  fundingCall,
  invalidateCall,
  planId,
  homeCall,
  removeCall,
  revokeCall,
  scheduleId,
  startCalls,
  throughAccount,
  transferCall,
  type Call,
  type RepeatTerms,
  type StopTerms,
} from './plans.js';

/**
 * What a person agreed to, as far as their wallet has to send something for it. Every transaction is opened down to its last call. Of each act it is
 * written down what has to be in it, starting from the thing that was pressed, and what may come along with which figure. Whatever isn't written there
 * may not go to the wallet, and neither may an act that lacks a part.
 */
export type Act =
  /** The permission that a swap or a limit order needs. `units`: what the order sells. */
  | { readonly does: 'order'; readonly token: Address; readonly units: bigint }
  /** A repeated order or a stop. `units`: all it sells. `terms`: what was read, with the one thing that isn't known before: the number of its fee text. */
  | {
      readonly does: 'plan';
      readonly id: Hex;
      readonly token: Address;
      readonly units: bigint;
      readonly fee: Fee;
      readonly handler: Address;
      readonly terms: (appData: Hex) => Hex;
    }
  /** Ends these repeated orders and stops for good. */
  | { readonly does: 'end'; readonly plans: readonly Ended[] }
  /** Only lowers what may still be taken from the wallet for these, after they were ended. */
  | { readonly does: 'lower'; readonly plans: readonly Ended[] }
  /** Makes one signed order impossible. */
  | { readonly does: 'rule out'; readonly uid: Hex }
  /** Takes away what no running order needs, or all of it. Neither ever lets more be taken than before. */
  | { readonly does: 'allow'; readonly to: 'needed' | 'nothing' }
  /** Lets just so much be taken again, because the running orders need more than is allowed. The person has read the figure. */
  | { readonly does: 'raise'; readonly token: Address; readonly of: 'orders' | 'plans'; readonly units: bigint }
  /** Lets no more be taken than the running orders need, also where the rest may be for another app. The person has read both figures. */
  | { readonly does: 'cut'; readonly token: Address; readonly of: 'orders' | 'plans'; readonly units: bigint }
  /** Brings home what waits in the order account. */
  | { readonly does: 'bring home' };

/** `params`: missing for one from elsewhere, of which nothing but its number is known. */
type Ended = Pick<PlanView, 'id' | 'schedule' | 'sellToken' | 'stillTakes' | 'stillUses'> & Partial<PlanView>;
interface Placed<T> {
  readonly id: Hex;
  readonly fee: Fee;
  /** Just what the person read. */
  readonly terms: Omit<T, 'appData'>;
}
export const placesRepeat = ({ id, fee, terms }: Placed<RepeatTerms>): Act => ({
  does: 'plan',
  id,
  fee,
  token: terms.sellToken,
  units: terms.sellPerPart * BigInt(terms.parts),
  handler: NETWORK.ours.repeatOrder,
  terms: (appData) => encodeRepeat({ ...terms, appData }),
});
export const placesStop = ({ id, fee, terms }: Placed<StopTerms>): Act => ({
  does: 'plan',
  id,
  fee,
  token: terms.sellToken,
  units: terms.sellAmount,
  handler: NETWORK.ours.stopOrder,
  terms: (appData) => encodeStop({ ...terms, appData }),
});

/**
 * `other`: there is something in it that this doesn't take. `changed`: it is that very thing, with a figure that isn't the one the person read.
 * `missing`: what was agreed to isn't in it, or not all of it.
 */
export type Wrong = 'other' | 'changed' | 'missing';
interface Who {
  readonly wallet: Address;
  readonly view: WalletView;
}
/** The same in small letters, as the calls carry it. */
interface Asked extends Who {
  readonly view: WalletView & { readonly account: Address };
}

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
/** An approval this large was given without a limit, by another app. */
const NO_LIMIT = 1n << 255n;
const { vaultRelayer, poller, accounts, composable } = NETWORK.cow;
const tokenAt = (address: string) => NETWORK.tokens.find((t) => same(t.address, address));

/** Our own fee: no more than is written down here, and for nobody else. */
export const knownFee = ({ bps, recipient }: Pick<DeskView['fee'], 'bps' | 'recipient'>): boolean =>
  bps === 0
    ? recipient === null
    : Number.isInteger(bps) && bps > 0 && bps <= NETWORK.fee.mostBps && recipient !== null && same(recipient, NETWORK.fee.recipient);

/** Every contract, coin and price feed is the one that is written down here, and so is our fee. The service names them too, and may be wrong or somebody else. */
export function knownDesk(desk: DeskView): boolean {
  const { cow, ours } = NETWORK;
  // One of ours may be missing on a network. CoW's never are.
  const known = new Map<string, { address: string; ours: boolean }>([
    ...Object.entries(cow).map(([name, address]) => [name, { address, ours: false }] as const),
    ...Object.entries(ours).map(([name, address]) => [name, { address, ours: true }] as const),
  ]);
  const said = Object.entries(desk.contracts);
  return (
    said.length === known.size &&
    said.every(([name, address]) => {
      const is = known.get(name);
      return is !== undefined && (address === null ? is.ours : same(address, is.address));
    }) &&
    desk.chainId === NETWORK.chainId &&
    knownFee(desk.fee) &&
    desk.tokens.every((t) => {
      const is = tokenAt(t.address);
      return is !== undefined && is.symbol === t.symbol && is.decimals === t.decimals && same(is.feed, t.feed);
    }) &&
    new Set(desk.tokens.map((t) => t.address.toLowerCase())).size === desk.tokens.length
  );
}

/** A call, if it is written just as our own code writes it. Anything between, in front of or behind it makes it another one. */
const exact = ({ target, callData }: Call, made: Call): boolean => same(target, made.target) && same(callData, made.callData);

interface Approval {
  readonly token: Address;
  readonly spender: Address;
  readonly units: bigint;
}
function approvalIn(call: Call): Approval | null {
  const token = tokenAt(call.target)?.address;
  if (token === undefined) return null;
  const { functionName, args } = decodeFunctionData({ abi: TOKEN_ABI, data: call.callData });
  if (functionName !== 'approve') return null;
  const [spender, units] = args;
  return exact(call, approve(token, spender, units)) ? { token, spender, units } : null;
}
const asCall = (step: Step): Call => ({ target: hexOf(step.to), callData: hexOf(step.data) });
/** What the wallet itself allows with this transaction, and the approval it replaces. It goes out only while that one is there. */
function approvalOf(step: Step, wallet: Address): (Approval & { readonly before: bigint }) | null {
  const is = approvalIn(asCall(step));
  if (is === null || (!same(is.spender, vaultRelayer) && !same(is.spender, poller)) || step.onlyIf === null) return null;
  const asked = asksFor(step, is.token, { wallet, spender: is.spender });
  return asked === null ? null : { ...is, before: asked };
}
/** The approval that has to be there when this goes out. Null: it asks for something else. */
function asksFor({ onlyIf }: Step, token: Address, { wallet, spender }: { wallet: Address; spender: Address }): bigint | null {
  if (onlyIf === null || !/^0x[0-9a-f]{64}$/i.test(onlyIf.result)) return null;
  const right = exact({ target: hexOf(onlyIf.to), callData: hexOf(onlyIf.data) }, allowanceCall(token, { owner: wallet, spender }));
  return right ? BigInt(onlyIf.result) : null;
}
/** What the order account is told to do. Null: it isn't that, or a call in it may fail, sends ETH or runs somebody's code as its own. */
function callsIn(step: Step): readonly Call[] | null {
  if (!same(step.to, accounts)) return null;
  const { functionName, args } = decodeFunctionData({ abi: ACCOUNTS_ABI, data: hexOf(step.data) });
  if (functionName !== 'executeOwnHooks') return null;
  const calls = args[0].map(({ target, callData }) => ({ target, callData }));
  return calls.length > 0 && same(throughAccount(calls), step.data) ? calls : null;
}

/** What the person read about one coin. Null: it isn't known now. */
function figuresOf(view: WalletView, token: string) {
  const [b, is] = [view.balances.find((x) => same(x.token, token)), tokenAt(token)];
  if (b === undefined || is === undefined) return null;
  const units = (text: string) => parseUnits(text, is.decimals);
  const of = (allowed: string, needed: string, how: string) => {
    const [may, need] = [units(allowed), units(needed)];
    // What another app may need stays on top. What can't be judged yet, because an order was placed a moment ago, is one of the two.
    const base = (how === 'shared' || how === 'unknown') && may > need ? may : need;
    return { allowed: may, needed: need, base, judged: how !== 'unknown' };
  };
  return {
    orders: of(b.allowedForOrders, b.neededForOrders, b.orderApproval),
    plans: of(b.allowedForPlans, b.neededForPlans, b.planApproval),
    account: of(b.allowedFromAccount, b.neededFromAccount, b.accountApproval),
    holds: units(b.wallet),
    waits: units(b.account),
    free: units(b.free),
  };
}

/**
 * The rules by which our own orders go. When one of these contracts gets another address, the earlier one stays in its list for as long as an order goes by
 * it, just as in ONCHAIN_DESK_OLD_REPEAT_ORDERS of the service. Else nobody could end it from the page.
 */
const REPEATS: readonly string[] = [NETWORK.ours.repeatOrder];
const STOPS: readonly string[] = [NETWORK.ours.stopOrder];
/**
 * The terms of a repeated order or a stop, read out of the very text that its number is the hash of. What the service writes beside that has to say the
 * same, or somebody ends a stop that they took for something else. Null: it doesn't.
 */
export function provenPlan(p: PlanView, { wallet, account }: { wallet: string; account: string }): RepeatTerms | StopTerms | null {
  if (p.params === undefined) return null;
  const params = { handler: lowerHex(hexOf(p.params.handler)), salt: hexOf(p.params.salt), staticInput: hexOf(p.params.staticInput) };
  const { handler, salt } = params;
  const by = { funder: lowerHex(hexOf(wallet)), handler, account: lowerHex(hexOf(account)), salt };
  const known =
    same(planId(params), p.id) &&
    same(p.wallet, wallet) &&
    same(p.account, account) &&
    (p.kind === 'stop' ? STOPS : REPEATS).some((rule) => same(handler, rule)) &&
    (p.schedule === null || same(p.schedule, scheduleId(by)));
  const [sell, buy] = [tokenAt(p.sellToken), tokenAt(p.buyToken)];
  if (!known || sell === undefined || buy === undefined) return null;
  const said = {
    one: parseUnits(p.sellPerPart, sell.decimals),
    least: p.atLeast === null ? null : parseUnits(p.atLeast, buy.decimals),
    takes: parseUnits(p.stillTakes, sell.decimals),
    uses: parseUnits(p.stillUses, sell.decimals),
  };
  // What it can still take is no more than all of it, and one that is over or fetches nothing takes nothing.
  const most = p.state === 'active' ? said.one * BigInt(p.partsInAll) : 0n;
  if (said.takes > said.uses || said.uses > most || (p.schedule === null && said.takes > 0n)) return null;
  const goes = (t: RepeatTerms | StopTerms): boolean =>
    same(t.sellToken, sell.address) && same(t.buyToken, buy.address) && same(t.receiver, wallet);
  if (p.kind === 'stop') {
    const t = decodeStop(params.staticInput);
    const right = t.sellAmount === said.one && t.leastAmount === said.least && t.validTo === p.endsAt && p.partsInAll === 1;
    return goes(t) && right && p.trigger !== null && t.trigger === parseUnits(p.trigger, 18) ? t : null;
  }
  const t = decodeRepeat(params.staticInput);
  const price = t.sellPerPart === said.one && t.leastPerPart === said.least && t.toleranceBps === p.toleranceBps;
  return goes(t) && price && t.parts === p.partsInAll && t.firstAt + (t.parts - 1) * t.every + t.openFor - 1 === p.endsAt ? t : null;
}
/**
 * Whether what the service says all of them need, of one coin, is what the orders on the page need when they are added up here, each of them being what its
 * number says. Else a permission could be for an order that nobody was shown.
 */
function addsUp(view: WalletView, token: string): boolean {
  const [b, is] = [view.balances.find((x) => same(x.token, token)), tokenAt(token)];
  if (b === undefined || is === undefined || !view.plans.every((p) => provenPlan(p, view) !== null)) return false;
  const uses = view.plans.filter((p) => same(p.sellToken, token)).reduce((n, p) => n + parseUnits(p.stillUses, is.decimals), 0n);
  return (
    parseUnits(b.neededForOrders, is.decimals) === takenBy(view, token, 'orders') &&
    parseUnits(b.neededForPlans, is.decimals) === takenBy(view, token, 'plans') &&
    parseUnits(b.neededFromAccount, is.decimals) === uses
  );
}

/** Null: these transactions do what was agreed to, and nothing else. */
export function wrongIn(steps: readonly Step[], act: Act, { wallet, view }: Who): Wrong | null {
  try {
    const who = { wallet: lowerHex(wallet), view: { ...view, account: lowerHex(view.account) } };
    const [only] = steps.length === 1 ? steps : [];
    if (steps.some((s) => s.value !== '0')) return 'other';
    switch (act.does) {
      case 'order':
        return holds(steps, ordering(act, who), who);
      case 'plan':
        return ofPlan(steps, act, who);
      case 'end':
        return holds(steps, ending(act.plans, who), who) ?? (endsFirst(steps, act.plans, who) ? null : 'other');
      case 'lower':
        return holds(steps, lowering(act.plans, who), who);
      case 'rule out':
        if (steps.length === 0) return 'missing';
        return only?.onlyIf === null && exact(asCall(only), invalidateCall(act.uid)) ? null : 'other';
      case 'allow':
        return holds(steps, allowing(act.to, who), who);
      case 'raise':
      case 'cut':
        return holds(steps, setting(act, who), who);
      case 'bring home':
        return ofHome(steps, who);
    }
  } catch {
    // It can't even be read.
    return 'other';
  }
}

/** One thing that a transaction changes, by the name of what it changes. A permission has the figure it is set to, and the wallet's own the one before. */
interface Change {
  readonly of: string;
  readonly by: 'wallet' | 'account';
  readonly units: bigint;
  readonly before: bigint | null;
  /** Which of the transactions it is in. */
  readonly step: number;
}
type Purse = 'orders' | 'plans' | 'account';
const permission = (purse: Purse, token: string): string => `${purse} ${lowerHex(hexOf(token))}`;
const removal = (id: string): string => `ends ${lowerHex(hexOf(id))}`;
const revocation = (schedule: string): string => `fetches nothing for ${lowerHex(hexOf(schedule))}`;

/** All that these transactions change. Null: there is something in them that is none of this. */
function changesIn(steps: readonly Step[], { wallet, view: { account } }: Asked): readonly Change[] | null {
  const all: Change[] = [];
  for (const [n, step] of steps.entries()) {
    const a = approvalOf(step, wallet);
    if (a !== null) {
      all.push({
        of: permission(same(a.spender, poller) ? 'plans' : 'orders', a.token),
        by: 'wallet',
        units: a.units,
        before: a.before,
        step: n,
      });
      continue;
    }
    const calls = step.onlyIf === null ? callsIn(step) : null;
    if (calls === null) return null;
    for (const call of calls) {
      const of = changeIn(call, { wallet, account });
      if (of === null) return null;
      all.push({ units: 0n, before: null, ...of, by: 'account', step: n });
    }
  }
  return all;
}
function changeIn(call: Call, { wallet, account }: { wallet: Address; account: Address }): { of: string; units?: bigint } | null {
  if (same(call.target, composable)) {
    const { functionName, args } = decodeFunctionData({ abi: COMPOSABLE_ABI, data: call.callData });
    return functionName === 'remove' && exact(call, removeCall(args[0])) ? { of: removal(args[0]) } : null;
  }
  if (same(call.target, poller)) {
    const { functionName, args } = decodeFunctionData({ abi: POLLER_ABI, data: call.callData });
    if (functionName !== 'revokeFromShed') return null;
    const [handler, , , salt, epoch] = args;
    const right = exact(call, revokeCall({ handler, salt }, { epoch, wallet, account }));
    return right ? { of: revocation(scheduleId({ funder: wallet, handler, account, salt })) } : null;
  }
  const a = approvalIn(call);
  return a !== null && same(a.spender, vaultRelayer) ? { of: permission('account', a.token), units: a.units } : null;
}

/** What one act says of each thing it touches. `must`: without it, it isn't that act. `right`: the figures it may have. */
interface Said {
  readonly must: boolean;
  readonly right: (change: Change) => boolean;
}
type Statement = ReadonlyMap<string, Said>;
const always = (): boolean => true;

/** Everything that was said has to be there, once, and nothing else. */
function holds(steps: readonly Step[], says: Statement | null, who: Asked): Wrong | null {
  if (says === null) return 'changed';
  const changes = changesIn(steps, who);
  if (changes === null || new Set(changes.map((c) => c.of)).size < changes.length || changes.some((c) => !says.has(c.of))) return 'other';
  const there = (of: string) => changes.some((c) => c.of === of);
  if ([...says].some(([of, { must }]) => must && !there(of))) return 'missing';
  return changes.every((c) => says.get(c.of)?.right(c)) ? null : 'changed';
}

/**
 * One signed order more: what all of them need together with it, no more and no less. Then none of them trades on the permission of another. What may be for
 * another app stays on top of that, and it is what the wallet allows at that moment, or nothing goes out.
 */
function ordering({ token, units }: Extract<Act, { does: 'order' }>, { view }: Asked): Statement | null {
  const is = figuresOf(view, token)?.orders;
  if (is === undefined || !addsUp(view, token)) return null;
  // One without a limit was given by another app, and nothing is changed about it.
  if (is.allowed >= NO_LIMIT) return new Map();
  const all = is.base + units;
  return new Map([
    [
      permission('orders', token),
      { must: is.allowed !== all, right: (c) => c.units === all && (is.base === is.needed || c.before === is.allowed) },
    ],
  ]);
}
/**
 * How far the permissions for one coin may go down once these have ended, from the figure that is there: to what the others that sell it still take. Where
 * another app may need some of it, only by what these took.
 */
function floorsOf(view: WalletView, token: string, ended: readonly Ended[]) {
  const [is, b] = [tokenAt(token), view.balances.find((x) => same(x.token, token))];
  if (is === undefined || b === undefined) return null;
  const others = view.plans.filter((p) => !ended.some((e) => same(e.id, p.id)));
  const floor = (of: 'stillTakes' | 'stillUses', how: string) => {
    const sum = (plans: readonly Ended[]) =>
      plans.filter((p) => same(p.sellToken, token)).reduce((n, p) => n + parseUnits(p[of], is.decimals), 0n);
    const [need, took] = [sum(others), sum(ended)];
    return (before: bigint) => (how === 'shared' && before - took > need ? before - took : need);
  };
  return { wallet: floor('stillTakes', b.planApproval), account: floor('stillUses', b.accountApproval) };
}
/** The coins these sold, each with how far its permissions may go down. One that isn't known is left out, and so none of its may change. */
const coinsOf = (plans: readonly Ended[], view: WalletView) =>
  [...new Set(plans.map((p) => lowerHex(hexOf(p.sellToken))))].flatMap((token) => {
    const floors = floorsOf(view, token, plans);
    return floors === null ? [] : [{ token, floors }];
  });
const lowers = (floor: (before: bigint) => bigint, before: bigint | null, units: bigint): boolean =>
  before !== null && units < before && units >= floor(before);

/**
 * Each of them by name, out of the order account and out of what is fetched from the wallet. What may be taken for their coin may be lowered with it, down
 * to what the others still need.
 */
function ending(plans: readonly Ended[], { view }: Asked): Statement | null {
  if (plans.length === 0) return null;
  // Whoever ends one goes by what they read of it. One from elsewhere has only its number.
  if (view.plans.some((p) => plans.some((e) => same(e.id, p.id)) && provenPlan(p, view) === null)) return null;
  const says = new Map<string, Said>();
  for (const { id, schedule } of plans) {
    says.set(removal(id), { must: true, right: always });
    if (schedule !== null) says.set(revocation(schedule), { must: true, right: always });
  }
  for (const { token, floors } of coinsOf(plans, view)) {
    const allowed = figuresOf(view, token)?.account.allowed ?? 0n;
    says.set(permission('account', token), { must: false, right: (c) => lowers(floors.account, allowed, c.units) });
    says.set(permission('plans', token), { must: false, right: (c) => lowers(floors.wallet, c.before, c.units) });
  }
  return says;
}
/**
 * What the order account does comes first, and both halves of an order's end are in one transaction. So whoever stops halfway has either ended an order or
 * not touched it, and a permission is lowered only for one that is over.
 */
function endsFirst(steps: readonly Step[], plans: readonly Ended[], who: Asked): boolean {
  const changes = changesIn(steps, who) ?? [],
    at = (of: string) => changes.find((c) => c.of === of)?.step,
    over = Math.max(...plans.map((p) => at(removal(p.id)) ?? steps.length));
  return (
    plans.every((p) => p.schedule === null || at(removal(p.id)) === at(revocation(p.schedule))) &&
    changes.every((c) => (c.by === 'wallet' ? c.step > over : c.step <= over))
  );
}
function lowering(plans: readonly Ended[], { view }: Asked): Statement {
  return new Map(
    coinsOf(plans, view).map(({ token, floors }) => [
      permission('plans', token),
      { must: true, right: (c) => lowers(floors.wallet, c.before, c.units) },
    ]),
  );
}
/**
 * Every permission that is more than the running orders need, set to just that or to nothing. One that another app may need is left alone in the first. None
 * goes up here: whoever takes something away has read nothing of that.
 */
function allowing(to: 'needed' | 'nothing', { view }: Asked): Statement {
  const says = new Map<string, Said>();
  for (const b of view.balances) {
    const is = figuresOf(view, b.token);
    // What is needed isn't what the orders on the page need: nothing of this coin is touched.
    if (is === null || (to === 'needed' && !addsUp(view, b.token))) continue;
    for (const [purse, how] of [
      ['orders', b.orderApproval],
      ['plans', b.planApproval],
      ['account', b.accountApproval],
    ] as const) {
      const { allowed, needed } = is[purse];
      if (to === 'needed' && (how === 'shared' || allowed <= needed)) continue;
      says.set(
        permission(purse, b.token),
        to === 'nothing'
          ? { must: allowed > 0n, right: (c) => c.units === 0n }
          : { must: how === 'high', right: (c) => c.units === needed && c.units < (c.before ?? allowed) },
      );
    }
  }
  return says;
}

/**
 * What the orders on the page can still take out of the wallet, of one coin and by one of its two permissions. Added up here: a sum that the service names
 * by itself may be any. Null: a coin that nobody here knows.
 */
export function takenBy({ orders, plans }: Pick<WalletView, 'orders' | 'plans'>, token: string, of: 'orders' | 'plans'): bigint | null {
  const is = tokenAt(token);
  if (is === undefined) return null;
  const all =
    of === 'plans'
      ? plans.filter((p) => same(p.sellToken, token)).map((p) => p.stillTakes)
      : orders
          .filter(
            (o) => same(o.sellToken, token) && (o.mayStillTrade || o.state === 'stored' || o.state === 'open' || o.state === 'cancelling'),
          )
          .map((o) => o.sellAmount);
  return all.reduce((sum, x) => sum + parseUnits(x, is.decimals), 0n);
}
/** To just what the orders on the page take, up or down as it was read there. What another app may need isn't in that, and `cut` says so to the person. */
function setting({ does, token, of, units }: Extract<Act, { does: 'raise' | 'cut' }>, { view }: Asked): Statement | null {
  if (units !== takenBy(view, token, of) || !addsUp(view, token)) return null;
  const right = ({ before }: Change): boolean => before !== null && (does === 'raise' ? before < units : before > units);
  return new Map([[permission(of, token), { must: true, right: (c) => c.units === units && right(c) }]]);
}

/**
 * One permission for one new repeated order or stop: just what it takes on top of what the others need and of what another app may need. Only where that
 * can't be judged yet it may be without the last one.
 */
const grows = (
  units: bigint,
  { needed, base, judged }: { needed: bigint; base: bigint; judged: boolean },
  act: { units: bigint },
): boolean => units === base + act.units || (!judged && units >= needed + act.units && units < base + act.units);

function ofPlan(steps: readonly Step[], act: Extract<Act, { does: 'plan' }>, { wallet, view }: Asked): Wrong | null {
  const last = steps.at(-1);
  const first = steps.length > 1 ? (steps[0] ?? null) : null;
  const is = figuresOf(view, act.token);
  if (last === undefined || steps.length > 2) return 'other';
  if (is === null || !addsUp(view, act.token)) return 'changed';
  const a = first && approvalOf(first, wallet);
  if (first !== null && (a === null || !same(a.spender, poller) || !same(a.token, act.token))) return 'other';
  if (a !== null && !grows(a.units, is.plans, act)) return 'changed';
  // It is placed only while the permission for it is there, and that is enough for the others too.
  const there = asksFor(last, act.token, { wallet, spender: poller });
  if (last.onlyIf !== null ? there === null || (a !== null && there !== a.units) : a !== null) return 'other';
  if (there === null ? is.plans.allowed < NO_LIMIT : !grows(there, is.plans, act)) return 'changed';

  const calls = callsIn(last);
  if (calls === null || calls.length > 3) return 'other';
  const [allow, makes] = calls.length === 3 ? calls : [undefined, calls.at(-2)];
  const allows = allow === undefined ? null : approvalIn(allow);
  if (makes === undefined || (allow !== undefined && allows === null)) return 'other';
  const made = decodeFunctionData({ abi: COMPOSABLE_ABI, data: makes.callData });
  if (made.functionName !== 'create') return 'other';
  const { salt } = made.args[0];
  const account = view.account;
  const schedule = scheduleId({ funder: wallet, handler: act.handler, account, salt });
  const params = { handler: act.handler, salt, staticInput: act.terms(planAppData(act.fee, fundingCall(schedule)).hash) };
  const right = throughAccount(
    startCalls({ params, epoch: 0n, wallet, account, sellToken: act.token, allow: allows === null ? null : allows.units }),
  );
  if (!same(right, last.data) || !same(planId(params), act.id)) return 'other';
  if (allows === null) return is.account.allowed >= NO_LIMIT ? null : 'changed';
  if (!same(allows.token, act.token)) return 'other';
  return grows(allows.units, is.account, act) ? null : 'changed';
}

/**
 * Whether bringing a coin home has to end this order for it too. The account lets CoW take less than one part of it, so it can't trade, but would once
 * more may be taken. Or it was stopped or is over, and the account still agrees to it or the network can still take that back. One that traded and
 * isn't in a final block keeps its money instead. `allowed`: what CoW may take of that coin out of the order account.
 */
export function endsWithHome(p: Pick<PlanView, 'state' | 'settled' | 'canStop' | 'sellToken' | 'sellPerPart'>, allowed: bigint): boolean {
  if (p.state === 'settling') return false;
  if (p.state !== 'active') return p.canStop || (p.state === 'stopped' && !p.settled);
  const coin = tokenAt(p.sellToken);
  return coin !== undefined && allowed < parseUnits(p.sellPerPart, coin.decimals);
}

/** Of each coin all that waits and no running order needs, to the wallet itself, and by name every order for it that has to end with that, no other. */
function ofHome(steps: readonly Step[], { wallet, view }: Asked): Wrong | null {
  const account = view.account;
  const [step] = steps.length === 1 ? steps : [];
  const [once, ...calls] = (step?.onlyIf === null ? callsIn(step) : null) ?? [];
  if (once === undefined || !same(once.target, poller)) return 'other';
  const { functionName: counts, args: counted } = decodeFunctionData({ abi: POLLER_ABI, data: once.callData });
  if (counts !== 'revokeFromShed' || !exact(once, homeCall({ epoch: counted[4], wallet, account }))) return 'other';
  const home = new Set<string>();
  /** The amounts that have to be there still, in the order account and in the wallet: whatever an order fetched meanwhile has left the wallet. */
  const checked: { token: Address; of: Address; units: bigint }[] = [];
  const ended: Call[] = [];
  for (const call of calls) {
    if (same(call.target, NETWORK.ours.repeatOrder)) {
      const { functionName, args } = decodeFunctionData({ abi: REPEAT_ABI, data: call.callData });
      if (functionName !== 'requireBalance') return 'other';
      const [token, , units] = args;
      const of = [account, wallet][checked.length];
      if (of === undefined || !exact(call, balanceCheck(NETWORK.ours.repeatOrder, { token, account: of, units }))) return 'other';
      checked.push({ token, of, units });
      continue;
    }
    const token = tokenAt(call.target)?.address;
    if (token === undefined) {
      ended.push(call);
      continue;
    }
    const is = figuresOf(view, token);
    if (checked.length !== 2 || checked.some((c) => !same(c.token, token)) || home.has(token)) return 'other';
    const { functionName, args } = decodeFunctionData({ abi: TOKEN_ABI, data: call.callData });
    if (functionName !== 'transfer' || !exact(call, transferCall(token, { to: wallet, units: args[1] }))) return 'other';
    // Only what the page offers. Of any other coin nobody read which orders end with it.
    const offered = view.balances.some((b) => same(b.token, token) && b.home === 'free');
    if (is === null || !offered || !addsUp(view, token)) return 'changed';
    const ends = view.plans
      .filter((p) => same(p.sellToken, token) && endsWithHome(p, is.account.allowed))
      .map((p) => removeCall(hexOf(p.id)));
    if (!ended.every((c) => ends.some((e) => exact(c, e)))) return 'other';
    if (ended.length > ends.length) return 'other';
    if (!ends.every((e) => ended.some((c) => exact(c, e)))) return 'missing';
    if (checked[0]?.units !== is.waits || checked[1]?.units !== is.holds || args[1] !== is.free) return 'changed';
    home.add(token);
    ended.length = 0;
    checked.length = 0;
  }
  if (home.size === 0 || checked.length > 0 || ended.length > 0) return 'other';
  // What the page offers comes home whole.
  return view.balances.every((b) => b.home !== 'free' || figuresOf(view, b.token)?.free === 0n || [...home].some((t) => same(t, b.token)))
    ? null
    : 'missing';
}
