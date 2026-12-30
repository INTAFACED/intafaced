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
 * What a person agreed to, as far as their wallet has to send something for it. Every transaction is opened down to its last call and made anew from
 * this alone. Only what comes out the same, byte for byte, may go to the wallet.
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
  | { readonly does: 'end'; readonly plans: readonly Pick<PlanView, 'id' | 'schedule' | 'sellToken'>[] }
  /** Makes one signed order impossible. */
  | { readonly does: 'rule out'; readonly uid: Hex }
  /** Sets what may be taken to what the running orders need, or to nothing. */
  | { readonly does: 'allow'; readonly to: 'needed' | 'nothing' }
  /** Brings home what waits in the order account. */
  | { readonly does: 'bring home' };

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

/** `other`: there is something in it that this doesn't take. `changed`: it is that very thing, with a figure that isn't the one the person read. */
export type Wrong = 'other' | 'changed';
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
const { vaultRelayer, poller, accounts } = NETWORK.cow;
const tokenAt = (address: string) => NETWORK.tokens.find((t) => same(t.address, address));

/** Every contract, coin and price feed is the one that is written down here. The service names them too, and may be wrong or somebody else. */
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
    // What another app may need stays on top. So does what can't be judged yet, because an order was placed a moment ago.
    return { allowed: may, needed: need, base: (how === 'shared' || how === 'unknown') && may > need ? may : need };
  };
  return {
    orders: of(b.allowedForOrders, b.neededForOrders, b.orderApproval),
    plans: of(b.allowedForPlans, b.neededForPlans, b.planApproval),
    account: of(b.allowedFromAccount, b.neededFromAccount, b.accountApproval),
    waits: units(b.account),
    free: units(b.free),
  };
}

/** Null: these transactions do what was agreed to, and nothing else. */
export function wrongIn(steps: readonly Step[], act: Act, { wallet, view }: Who): Wrong | null {
  try {
    const who = { wallet: lowerHex(wallet), view: { ...view, account: lowerHex(view.account) } };
    const [only] = steps.length === 1 ? steps : [];
    if (steps.some((s) => s.value !== '0')) return 'other';
    switch (act.does) {
      case 'order':
        return ofOrder(steps, act, who);
      case 'plan':
        return ofPlan(steps, act, who);
      case 'end':
        return ofEnd(steps, act, who);
      case 'rule out':
        return only?.onlyIf === null && exact(asCall(only), invalidateCall(act.uid)) ? null : 'other';
      case 'allow':
        return ofAllow(steps, act, who);
      case 'bring home':
        return ofHome(steps, who);
    }
  } catch {
    // It can't even be read.
    return 'other';
  }
}

/** One permission for one new order: at least what it takes, and at most what the running ones need on top of that. */
function grows(a: Approval, { base }: { base: bigint }, act: { token: Address; units: bigint }): Wrong | null {
  if (!same(a.token, act.token)) return 'other';
  return a.units >= act.units && a.units <= base + act.units ? null : 'changed';
}

function ofOrder(steps: readonly Step[], act: Extract<Act, { does: 'order' }>, { wallet, view }: Asked): Wrong | null {
  const [first, ...more] = steps;
  if (first === undefined) return null;
  const a = approvalOf(first, wallet);
  if (more.length > 0 || a === null || !same(a.spender, vaultRelayer)) return 'other';
  const is = figuresOf(view, act.token);
  return is === null ? 'changed' : grows(a, { base: is.orders.needed }, act);
}

function ofPlan(steps: readonly Step[], act: Extract<Act, { does: 'plan' }>, { wallet, view }: Asked): Wrong | null {
  const last = steps.at(-1);
  const first = steps.length > 1 ? (steps[0] ?? null) : null;
  const is = figuresOf(view, act.token);
  if (last === undefined || steps.length > 2) return 'other';
  if (is === null) return 'changed';
  const a = first && approvalOf(first, wallet);
  if (first !== null && (a === null || !same(a.spender, poller))) return 'other';
  const wrong = a && grows(a, is.plans, act);
  if (wrong) return wrong;
  // It is placed only while the permission for it is there.
  const there = asksFor(last, act.token, { wallet, spender: poller });
  if (last.onlyIf !== null ? there === null || (a !== null && there !== a.units) : a !== null) return 'other';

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
  return grows(allows, is.account, act);
}

function ofEnd(steps: readonly Step[], { plans }: Extract<Act, { does: 'end' }>, { wallet, view }: Asked): Wrong | null {
  const account = view.account;
  const sold = (token: string) => plans.some((p) => same(p.sellToken, token));
  const ends = (call: Call): Wrong | null => {
    if (plans.some((p) => exact(call, removeCall(hexOf(p.id))))) return null;
    if (same(call.target, poller)) {
      const { functionName, args } = decodeFunctionData({ abi: POLLER_ABI, data: call.callData });
      if (functionName !== 'revokeFromShed') return 'other';
      const [handler, , , salt, epoch] = args;
      const its = scheduleId({ funder: wallet, handler, account, salt });
      const right = exact(call, revokeCall({ handler, salt }, { epoch, wallet, account }));
      return right && plans.some((p) => p.schedule !== null && same(p.schedule, its)) ? null : 'other';
    }
    const a = approvalIn(call);
    if (a === null || !same(a.spender, vaultRelayer) || !sold(a.token)) return 'other';
    return a.units < (figuresOf(view, a.token)?.account.allowed ?? 0n) ? null : 'changed';
  };
  for (const step of steps) {
    const a = approvalOf(step, wallet);
    if (a !== null) {
      // Ending something never allows more. The network is asked for the earlier one just before it goes out.
      if (!same(a.spender, poller) || !sold(a.token) || a.units >= a.before) return 'other';
      continue;
    }
    const calls = step.onlyIf === null ? callsIn(step) : null;
    if (calls === null) return 'other';
    for (const call of calls) {
      const wrong = ends(call);
      if (wrong) return wrong;
    }
  }
  return null;
}

function ofAllow(steps: readonly Step[], { to }: Extract<Act, { does: 'allow' }>, { wallet, view }: Asked): Wrong | null {
  const sets = (a: Approval, of: 'orders' | 'plans' | 'account'): Wrong | null => {
    const needed = to === 'nothing' ? 0n : figuresOf(view, a.token)?.[of].needed;
    return a.units === needed ? null : 'changed';
  };
  for (const step of steps) {
    const a = approvalOf(step, wallet);
    if (a !== null) {
      const wrong = sets(a, same(a.spender, poller) ? 'plans' : 'orders');
      if (wrong) return wrong;
      continue;
    }
    const calls = step.onlyIf === null ? callsIn(step) : null;
    if (calls === null) return 'other';
    for (const call of calls) {
      const inside = approvalIn(call);
      if (inside === null || !same(inside.spender, vaultRelayer)) return 'other';
      const wrong = sets(inside, 'account');
      if (wrong) return wrong;
    }
  }
  return null;
}

/** Of each coin all that waits and no running order needs, to the wallet itself, with the orders for it that ended or can't trade any more. */
function ofHome(steps: readonly Step[], { wallet, view }: Asked): Wrong | null {
  const account = view.account;
  const [step] = steps.length === 1 ? steps : [];
  const [once, ...calls] = (step?.onlyIf === null ? callsIn(step) : null) ?? [];
  if (once === undefined || !same(once.target, poller)) return 'other';
  const { functionName: counts, args: counted } = decodeFunctionData({ abi: POLLER_ABI, data: once.callData });
  if (counts !== 'revokeFromShed' || !exact(once, homeCall({ epoch: counted[4], wallet, account }))) return 'other';
  // It ended, or the account lets CoW take less than one part of it, so it can't trade and the page says so.
  const over = (token: string) => {
    const [is, coin] = [figuresOf(view, token), tokenAt(token)];
    const dead = (part: string) => is !== null && coin !== undefined && is.account.allowed < parseUnits(part, coin.decimals);
    return view.plans.filter((p) => same(p.sellToken, token) && (p.state !== 'active' || dead(p.sellPerPart)));
  };
  const home = new Set<string>();
  let checked: { token: Address; units: bigint } | null = null;
  const ended: Call[] = [];
  for (const call of calls) {
    if (same(call.target, NETWORK.ours.repeatOrder)) {
      const { functionName, args } = decodeFunctionData({ abi: REPEAT_ABI, data: call.callData });
      if (functionName !== 'requireBalance' || checked !== null) return 'other';
      const [token, , units] = args;
      if (!exact(call, balanceCheck(NETWORK.ours.repeatOrder, { token, account, units }))) return 'other';
      checked = { token, units };
      continue;
    }
    const token = tokenAt(call.target)?.address;
    if (token === undefined) {
      ended.push(call);
      continue;
    }
    const is = figuresOf(view, token);
    if (checked === null || !same(checked.token, token) || home.has(token)) return 'other';
    const { functionName, args } = decodeFunctionData({ abi: TOKEN_ABI, data: call.callData });
    if (functionName !== 'transfer' || !exact(call, transferCall(token, { to: wallet, units: args[1] }))) return 'other';
    if (!ended.every((c) => over(token).some((p) => exact(c, removeCall(hexOf(p.id)))))) return 'other';
    if (checked.units !== is?.waits || args[1] !== is.free) return 'changed';
    home.add(token);
    ended.length = 0;
    checked = null;
  }
  return home.size > 0 && checked === null && ended.length === 0 ? null : 'other';
}
