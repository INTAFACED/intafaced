import { encodeFunctionData, formatUnits, maxUint256, parseAbi, parseUnits, toHex, type Address, type Hex } from 'viem';
import { describe, expect, it } from 'vitest';
import { EXAMPLES } from '../examples.js';
import { NETWORK } from '../network.js';
import { madePlan, madeWallet } from '../sample.js';
import type { PlanView, Step, WalletView } from '../schemas.js';
import { ACCOUNTS_ABI, TOKEN_ABI } from './abi.js';
import { knownDesk, placesRepeat, placesStop, provenPlan, wrongIn, type Act } from './check.js';
import { orderAppData, orderOf, orderUid, planAppData } from './orders.js';
import {
  allowanceCall,
  approve,
  balanceCheck,
  homeCall,
  encodeRepeat,
  encodeStop,
  fundingCall,
  invalidateCall,
  planId,
  removeCall,
  removeManyCall,
  revokeCall,
  scheduleId,
  startCalls,
  throughAccount,
  transferCall,
  type Call,
} from './plans.js';

/**
 * What a wallet is asked to send, opened to its last call. That everything the service itself drafts passes here is shown by its own random stories
 * (services/svc-onchain-desk/test/memory); this file shows what doesn't pass.
 */
const [USDC, WETH] = NETWORK.tokens;
const { vaultRelayer, poller, settlement, composable, accounts } = NETWORK.cow;
const fee = EXAMPLES.desk.fee;
const SALT = toHex(77n, { size: 32 });
const NOBODY: Address = '0x9999999999999999999999999999999999999999';
const lower = <T extends string>(x: T) => x.toLowerCase() as T;
const usdc = (x: string) => parseUnits(x, 6);
const eth = (x: string) => parseUnits(x, 18);

const empty = EXAMPLES.wallet.empty;
const running = EXAMPLES.wallet.running;
const weekly = EXAMPLES.plans.weekly;
const wallet = lower(empty.wallet as Address);
const accountOf = (view: WalletView) => lower(view.account as Address);
const word = (n: bigint) => toHex(n, { size: 32 });

/** A transaction of the wallet's own, sent only while the earlier permission is there. */
const allows = (token: Address, spender: Address, units: bigint, before = 0n): Step => ({
  label: '',
  to: token,
  data: approve(token, spender, units).callData,
  value: '0',
  onlyIf: { to: token, data: allowanceCall(token, { owner: wallet, spender }).callData, result: word(before) },
});
const viaAccount = (calls: readonly Call[], onlyIf: Step['onlyIf'] = null): Step => ({
  label: '',
  to: accounts,
  data: throughAccount(calls),
  value: '0',
  onlyIf,
});
const wrong = (steps: readonly Step[], act: Act, view = empty) => wrongIn(steps, act, { wallet, view });

const STOP = {
  sellToken: WETH.address,
  buyToken: USDC.address,
  receiver: wallet,
  sellAmount: eth('1'),
  leastAmount: usdc('1746'),
  trigger: eth('1800'),
  validTo: 1_900_000_000,
} as const;
const REPEAT = {
  sellToken: USDC.address,
  buyToken: WETH.address,
  receiver: wallet,
  sellPerPart: usdc('100'),
  leastPerPart: eth('0.0125'),
  parts: 12,
  firstAt: 1_800_000_000,
  every: 604_800,
  openFor: 3_600,
  toleranceBps: 100,
} as const;
/** The two transactions that place it, with one thing in the rule or around it that the person didn't read. */
function placing(
  kind: 'stop' | 'repeat',
  { rule = {}, handler, funder = wallet }: { rule?: object; handler?: Address; funder?: Address } = {},
) {
  const by = handler ?? NETWORK.ours[kind === 'stop' ? 'stopOrder' : 'repeatOrder'];
  const account = accountOf(empty);
  const schedule = scheduleId({ funder: wallet, handler: by, account, salt: SALT });
  const appData = planAppData(fee, fundingCall(schedule)).hash;
  const staticInput = kind === 'stop' ? encodeStop({ ...STOP, appData, ...rule }) : encodeRepeat({ ...REPEAT, appData, ...rule });
  const params = { handler: by, salt: SALT, staticInput };
  const [token, units] = kind === 'stop' ? ([WETH.address, eth('1')] as const) : ([USDC.address, usdc('1200')] as const);
  const calls = startCalls({ params, epoch: 0n, wallet: funder, account, sellToken: token, allow: units });
  const there = { to: token, data: allowanceCall(token, { owner: wallet, spender: poller }).callData, result: word(units) };
  const id = planId(params);
  const act = kind === 'stop' ? placesStop({ id, fee, terms: STOP }) : placesRepeat({ id, fee, terms: REPEAT });
  return { calls, there, token, units, act, steps: [allows(token, poller, units), viaAccount(calls, there)] };
}

describe('placing an order', () => {
  it('passes when it is word for word what was read', () => {
    for (const kind of ['stop', 'repeat'] as const) {
      const { steps, act } = placing(kind);
      expect(wrong(steps, act)).toBeNull();
    }
  });

  // Catches: a look at whom a transaction calls and not at what it does there.
  it.each<[string, 'stop' | 'repeat', Parameters<typeof placing>[1]]>([
    ['a stop that pays somebody else', 'stop', { rule: { receiver: NOBODY } }],
    ['a stop at another price', 'stop', { rule: { trigger: eth('1900') } }],
    ['a stop that may bring less', 'stop', { rule: { leastAmount: 1n } }],
    ['a stop that sells more', 'stop', { rule: { sellAmount: eth('2') } }],
    ['a stop that lasts longer', 'stop', { rule: { validTo: 1_900_000_001 } }],
    ['a stop with another fee text', 'stop', { rule: { appData: orderAppData({ bps: 100, recipient: NOBODY }).hash } }],
    ['a stop by the rule of another contract', 'stop', { handler: NOBODY }],
    ['a stop that somebody else’s wallet pays for', 'stop', { funder: NOBODY }],
    ['a repeated order that pays somebody else', 'repeat', { rule: { receiver: NOBODY } }],
    ['a repeated order for another coin', 'repeat', { rule: { buyToken: NOBODY } }],
    ['a repeated order with more parts', 'repeat', { rule: { parts: 13 } }],
    ['a repeated order that may sell further below the price', 'repeat', { rule: { toleranceBps: 500 } }],
    ['a repeated order that begins later', 'repeat', { rule: { firstAt: 1_800_000_001 } }],
  ])('%s: nothing is signed', (_what, kind, change) => {
    const honest = placing(kind);
    const other = placing(kind, change);
    expect(wrong(other.steps, honest.act)).toBe('other');
    // Not even when the number of the order is its own.
    expect(wrong(other.steps, { ...honest.act, id: other.act.does === 'plan' ? other.act.id : '0x' } as Act)).toBe('other');
  });

  it('nothing else may come along, and no permission may be larger', () => {
    const { calls, there, steps, act, token, units } = placing('stop');
    const [first, last] = steps as [Step, Step];
    const steal = transferCall(token, { to: NOBODY, units: 1n });
    const all: [Step[], 'other' | 'changed'][] = [
      [[first, viaAccount([...calls, steal], there)], 'other'],
      [[first, viaAccount([steal, ...calls.slice(1)], there)], 'other'],
      [[first, viaAccount([calls[0]!, steal, calls[1]!, calls[2]!], there)], 'other'],
      [[first, last, allows(token, poller, 0n)], 'other'],
      [[last, first], 'other'],
      [[first, { ...last, onlyIf: null }], 'other'],
      [[first, { ...last, onlyIf: { ...there, to: USDC.address } }], 'other'],
      [[first, { ...last, data: `${last.data}00` }], 'other'],
      [[{ ...first, onlyIf: null }, last], 'other'],
      [[allows(token, vaultRelayer, units), last], 'other'],
      [[allows(token, composable, units), last], 'other'],
      [[allows(token, NOBODY, units), last], 'other'],
      [[allows(USDC.address, poller, 1n), last], 'other'],
      [[allows(token, poller, units + 1n), last], 'changed'],
      [[allows(token, poller, maxUint256), last], 'changed'],
      [[first, viaAccount([approve(token, vaultRelayer, maxUint256), ...calls.slice(1)], there)], 'changed'],
      [[first, viaAccount([approve(token, NOBODY, units), ...calls.slice(1)], there)], 'other'],
    ];
    for (const [i, [given, how]] of all.entries()) expect(wrong(given, act), `${i}`).toBe(how);
  });

  // Catches: a new order placed on the permission that another one needs, which then can’t trade any more.
  it('leaves the others all that they need', () => {
    const { calls, there, steps, act, token, units } = placing('repeat');
    const more = madeWallet(running, { plans: [madePlan({ ...weekly, sellPerPart: '7', stillTakes: '7', stillUses: '7' })] });
    expect(wrong(steps, act, more)).toBe('changed');
    const all = units + usdc('7');
    const enough = (inAccount: bigint) => [
      allows(token, poller, all),
      viaAccount([approve(token, vaultRelayer, inAccount), ...calls.slice(1)], { ...there, result: word(all) }),
    ];
    expect(wrong(enough(all), act, more)).toBeNull();
    expect(wrong(enough(all - 1n), act, more)).toBe('changed');
    // Nor is it placed on what is allowed now, when that isn't enough for both.
    expect(wrong([viaAccount(calls, there)], act, more)).toBe('changed');
    expect(wrong([viaAccount(calls)], act, more)).toBe('changed');
  });

  // Catches: a new order that takes a little of what another app's order in the same account needs.
  it('leaves another app all that is allowed for it, to the last unit', () => {
    const { calls, there, act, token, units } = placing('repeat');
    const mine = madeWallet(running, { plans: [madePlan({ ...weekly, sellPerPart: '7', stillTakes: '7', stillUses: '7' })] });
    const as = (planApproval: 'shared' | 'unknown'): WalletView => ({
      ...mine,
      balances: mine.balances.map((b) => ({
        ...b,
        allowedForPlans: '20',
        planApproval,
        allowedFromAccount: '30',
        accountApproval: planApproval,
      })),
    });
    const given = (fromWallet: string, inAccount: string) => {
      const all = units + usdc(fromWallet);
      const allow = approve(token, vaultRelayer, units + usdc(inAccount));
      return [allows(token, poller, all, usdc('20')), viaAccount([allow, ...calls.slice(1)], { ...there, result: word(all) })];
    };
    expect(wrong(given('20', '30'), act, as('shared'))).toBeNull();
    for (const [fromWallet, inAccount] of [
      ['19.999999', '30'],
      ['20', '29.999999'],
      ['7', '7'],
      ['20.000001', '30'],
    ] as const)
      expect(wrong(given(fromWallet, inAccount), act, as('shared'))).toBe('changed');
    // An order that was placed a moment ago isn't counted yet, and nobody can say whose that is.
    for (const it of ['7', '20'] as const) expect(wrong(given(it, it), act, as('unknown'))).toBeNull();
    expect(wrong(given('6.999999', '7'), act, as('unknown'))).toBe('changed');
  });

  it('a call that may fail, sends ETH or runs somebody’s code as its own is another one', () => {
    const { calls, there, steps, act } = placing('stop');
    const data = (change: object) =>
      encodeFunctionData({
        abi: ACCOUNTS_ABI,
        functionName: 'executeOwnHooks',
        args: [
          calls.map((c, i) => ({
            target: c.target,
            value: 0n,
            callData: c.callData,
            allowFailure: false,
            isDelegateCall: false,
            ...(i === 2 ? change : {}),
          })),
        ],
      });
    const given = (change: object) => [steps[0]!, { ...viaAccount(calls, there), data: data(change) }];
    expect(wrong(given({}), act)).toBeNull();
    for (const change of [{ allowFailure: true }, { value: 1n }, { isDelegateCall: true }]) expect(wrong(given(change), act)).toBe('other');
  });

  it('a swap or a limit order takes one permission, for the one contract that needs it', () => {
    const act: Act = { does: 'order', token: USDC.address, units: usdc('500') };
    expect(wrong([allows(USDC.address, vaultRelayer, usdc('500'))], act)).toBeNull();
    // Without it, it would trade on the permission of another one, or not at all. Only where enough is allowed nothing has to be sent.
    expect(wrong([], act)).toBe('missing');
    expect(wrong([], act, running)).toBe('missing');
    const enough = { ...running, balances: running.balances.map((b) => ({ ...b, allowedForOrders: '1400' })) };
    expect(wrong([], act, enough)).toBeNull();
    // More than all of them need goes down with it. Only one without a limit stays, which another app gave.
    const allowed = (allowedForOrders: string) => ({ ...running, balances: running.balances.map((b) => ({ ...b, allowedForOrders })) });
    expect(wrong([], act, allowed('1500'))).toBe('missing');
    expect(wrong([allows(USDC.address, vaultRelayer, usdc('1400'), usdc('1500'))], act, allowed('1500'))).toBeNull();
    expect(wrong([], act, allowed(formatUnits(maxUint256, USDC.decimals)))).toBeNull();
    // 900 are needed already. All of that stays allowed, and 500 more.
    expect(wrong([allows(USDC.address, vaultRelayer, usdc('1400'), usdc('900'))], act, running)).toBeNull();
    for (const units of ['500', '1399', '1401'])
      expect(wrong([allows(USDC.address, vaultRelayer, usdc(units), usdc('900'))], act, running)).toBe('changed');
    for (const other of [poller, composable, settlement, accounts, NETWORK.ours.stopOrder, NOBODY])
      expect(wrong([allows(USDC.address, other, usdc('500'))], act)).toBe('other');
    expect(wrong([allows(USDC.address, vaultRelayer, usdc('501'))], act)).toBe('changed');
    expect(wrong([allows(WETH.address, vaultRelayer, usdc('500'))], act)).toBe('other');
    expect(wrong([{ ...allows(USDC.address, vaultRelayer, usdc('500')), to: NOBODY }], act)).toBe('other');
    const transfer = encodeFunctionData({ abi: TOKEN_ABI, functionName: 'transfer', args: [NOBODY, 1n] });
    expect(wrong([{ ...allows(USDC.address, vaultRelayer, usdc('500')), data: transfer }], act)).toBe('other');
  });
});

describe('ending an order', () => {
  // Another repeated order of the same coin goes on, with six times 100 dollars to come.
  const other = madePlan({ ...weekly, stillTakes: '600', stillUses: '700' }, word(6n));
  const plan = madePlan(weekly, SALT);
  const alone = madeWallet(running, { plans: [plan, EXAMPLES.plans.stop] });
  const together = madeWallet(running, { plans: [...alone.plans, other] });
  const both: WalletView = {
    ...together,
    balances: together.balances.map((b) => (b.token === USDC.address ? { ...b, allowedForPlans: '1700', allowedFromAccount: '1800' } : b)),
  };
  const account = accountOf(running);
  const params = { handler: NETWORK.ours.repeatOrder, salt: SALT };
  const act: Act = { does: 'end', plans: [plan] };
  const revoke = revokeCall(params, { epoch: 0n, wallet, account });

  it('takes out this one and lowers what may be taken', () => {
    const calls = [removeCall(plan.id as Hex), revoke, approve(USDC.address, vaultRelayer, 0n)];
    expect(wrong([viaAccount(calls), allows(USDC.address, poller, 0n, usdc('1100'))], act, alone)).toBeNull();
    // The other one keeps what it needs.
    const less = [removeCall(plan.id as Hex), revoke, approve(USDC.address, vaultRelayer, usdc('700'))];
    expect(wrong([viaAccount(less), allows(USDC.address, poller, usdc('600'), usdc('1700'))], act, both)).toBeNull();
    // Its permission may stay as it is. That can be set right by itself.
    expect(wrong([viaAccount([removeCall(plan.id as Hex), revoke])], act, both)).toBeNull();
  });

  // Catches: "It is stopped" after nothing was sent, or only a permission; and another order that starves for it.
  it('isn’t one that leaves it out, in whole or in part, or takes from another order', () => {
    const [ends, lowers] = [
      viaAccount([removeCall(plan.id as Hex), revoke]),
      (to: string) => allows(USDC.address, poller, usdc(to), usdc('1700')),
    ];
    const all: [Step[], 'other' | 'changed' | 'missing'][] = [
      [[], 'missing'],
      [[lowers('600')], 'missing'],
      [[viaAccount([removeCall(plan.id as Hex)])], 'missing'],
      [[viaAccount([revoke]), lowers('600')], 'missing'],
      [[viaAccount([approve(USDC.address, vaultRelayer, usdc('700'))])], 'missing'],
      [[ends, lowers('599')], 'changed'],
      [[viaAccount([removeCall(plan.id as Hex), revoke, approve(USDC.address, vaultRelayer, usdc('699'))])], 'changed'],
      [[viaAccount([removeCall(plan.id as Hex), removeCall(plan.id as Hex), revoke])], 'other'],
      [[viaAccount([removeCall(plan.id as Hex), revoke, removeCall(other.id as Hex)])], 'other'],
    ];
    for (const [i, [given, how]] of all.entries()) expect(wrong(given, act, both), `${i}`).toBe(how);
    // Two that were pressed together are both in it.
    expect(wrong([ends], { does: 'end', plans: [plan, { ...other, schedule: null }] }, both)).toBe('missing');
    expect(
      wrong([ends, viaAccount([removeCall(other.id as Hex)])], { does: 'end', plans: [plan, { ...other, schedule: null }] }, both),
    ).toBeNull();
    expect(wrong([], { does: 'end', plans: [] }, both)).toBe('changed');
  });

  // Catches: a wallet that is asked for a permission first and, once that is confirmed, a page that says "stopped" of an order which goes on.
  it('begins with the end itself, whole, and only then lowers what the wallet allows', () => {
    const [out, off] = [removeCall(plan.id as Hex), revoke];
    const lowered = allows(USDC.address, poller, usdc('600'), usdc('1700'));
    const inAccount = approve(USDC.address, vaultRelayer, usdc('700'));
    expect(wrong([viaAccount([out, off, inAccount]), lowered], act, both)).toBeNull();
    for (const steps of [
      [lowered, viaAccount([out, off, inAccount])],
      [viaAccount([out]), lowered, viaAccount([off])],
      [viaAccount([out]), viaAccount([off]), lowered],
      [viaAccount([off]), viaAccount([out]), lowered],
      [viaAccount([out, off]), viaAccount([inAccount]), lowered],
    ])
      expect(wrong(steps, act, both)).toBe('other');
  });

  // Catches: a permission for signed orders given back by "stop it", and one that is raised where it may only be lowered.
  it('lowers afterwards only what was allowed for it, and never below what the others need', () => {
    const lower: Act = { does: 'lower', plans: [plan] };
    expect(wrong([allows(USDC.address, poller, usdc('600'), usdc('1700'))], lower, both)).toBeNull();
    const all: [Step[], 'other' | 'changed' | 'missing'][] = [
      [[], 'missing'],
      [[allows(USDC.address, poller, usdc('599'), usdc('1700'))], 'changed'],
      [[allows(USDC.address, poller, usdc('1700'), usdc('1700'))], 'changed'],
      [[allows(USDC.address, poller, usdc('1700'), usdc('600'))], 'changed'],
      [[allows(USDC.address, vaultRelayer, 0n, usdc('900'))], 'other'],
      [[allows(USDC.address, poller, usdc('600'), usdc('1700')), allows(USDC.address, vaultRelayer, usdc('900'), 0n)], 'other'],
      [[allows(WETH.address, poller, 0n, eth('1'))], 'other'],
      [[viaAccount([approve(USDC.address, vaultRelayer, usdc('700'))])], 'other'],
    ];
    for (const [i, [given, how]] of all.entries()) expect(wrong(given, lower, both), `${i}`).toBe(how);
  });

  // Catches: "stop this" that takes away what another app's order in the same account still needs.
  it('lowers a permission that another app may need only by what this one took', () => {
    const shared: WalletView = {
      ...both,
      balances: both.balances.map((b) =>
        b.token === USDC.address
          ? { ...b, allowedForPlans: '2000', planApproval: 'shared', allowedFromAccount: '2100', accountApproval: 'shared' }
          : b,
      ),
    };
    const stops = (inAccount: string, fromWallet: string) => [
      viaAccount([removeCall(plan.id as Hex), revoke, approve(USDC.address, vaultRelayer, usdc(inAccount))]),
      allows(USDC.address, poller, usdc(fromWallet), usdc('2000')),
    ];
    // It took 1,100 of each.
    expect(wrong(stops('1000', '900'), act, shared)).toBeNull();
    expect(wrong(stops('999', '900'), act, shared)).toBe('changed');
    expect(wrong(stops('1000', '899'), act, shared)).toBe('changed');
    expect(wrong([allows(USDC.address, poller, usdc('899'), usdc('2000'))], { does: 'lower', plans: [plan] }, shared)).toBe('changed');
    // Where nobody else needs any, it goes down to what our own others need.
    expect(wrong([allows(USDC.address, poller, usdc('600'), usdc('1700'))], { does: 'lower', plans: [plan] }, both)).toBeNull();
  });

  // Catches: "stop this" that ends another order, takes a coin, or allows more than before.
  it('and does nothing else', () => {
    const theirs = revokeCall({ ...params, salt: toHex(78n, { size: 32 }) }, { epoch: 0n, wallet, account });
    const all: [Step[], 'other' | 'changed'][] = [
      [[viaAccount([removeCall(word(5n))])], 'other'],
      [[viaAccount([theirs])], 'other'],
      [[viaAccount([removeManyCall])], 'other'],
      [[viaAccount([invalidateCall(EXAMPLES.orders.limit.uid as Hex)])], 'other'],
      [[viaAccount([revoke, transferCall(USDC.address, { to: wallet, units: 1n })])], 'other'],
      [[viaAccount([removeCall(plan.id as Hex), revoke, approve(USDC.address, vaultRelayer, maxUint256)])], 'changed'],
      [[viaAccount([revoke, approve(WETH.address, vaultRelayer, 0n)])], 'other'],
      [[viaAccount([revoke, approve(USDC.address, poller, 0n)])], 'other'],
      [[viaAccount([removeCall(plan.id as Hex), revoke]), allows(USDC.address, poller, usdc('1100'), usdc('1100'))], 'changed'],
      [[allows(USDC.address, vaultRelayer, 0n, usdc('500'))], 'other'],
      [[allows(WETH.address, poller, 0n, eth('1'))], 'other'],
    ];
    for (const [i, [given, how]] of all.entries()) expect(wrong(given, act, alone), `${i}`).toBe(how);
    // Without the number that the service names, nobody can say whose money it switches off.
    expect(wrong([viaAccount([revoke])], { does: 'end', plans: [{ ...plan, schedule: null }] }, alone)).toBe('other');
  });

  it('an order that was signed is ruled out by its own number and nothing more', () => {
    const uid = EXAMPLES.orders.limit.uid as Hex;
    const out = (id: Hex): Step => {
      const { target, callData } = invalidateCall(id);
      return { label: '', to: target, data: callData, value: '0', onlyIf: null };
    };
    const rule: Act = { does: 'rule out', uid };
    expect(wrong([out(uid)], rule)).toBeNull();
    expect(wrong([out(`${uid.slice(0, -2)}00` as Hex)], rule)).toBe('other');
    expect(wrong([out(uid), out(uid)], rule)).toBe('other');
    expect(wrong([{ ...out(uid), to: composable }], rule)).toBe('other');
    expect(wrong([], rule)).toBe('missing');
  });
});

describe('setting permissions right', () => {
  const view = madeWallet(running, {
    orders: [{ ...EXAMPLES.orders.limit, sellAmount: '7' }],
    plans: [madePlan({ ...weekly, sellPerPart: '1', stillTakes: '8', stillUses: '9' }), EXAMPLES.plans.stop],
  });
  it('sets each to the figure on the page, or to nothing', () => {
    const right = [
      allows(USDC.address, vaultRelayer, usdc('7'), usdc('500')),
      allows(USDC.address, poller, usdc('8'), usdc('1100')),
      viaAccount([approve(USDC.address, vaultRelayer, usdc('9'))]),
    ];
    const none = [allows(USDC.address, vaultRelayer, 0n, usdc('500')), viaAccount([approve(WETH.address, vaultRelayer, 0n)])];
    expect(wrong(right, { does: 'allow', to: 'needed' }, view)).toBeNull();
    const all = [
      ...none.slice(0, 1),
      allows(USDC.address, poller, 0n, usdc('1100')),
      allows(WETH.address, poller, 0n, eth('1')),
      viaAccount([approve(USDC.address, vaultRelayer, 0n), approve(WETH.address, vaultRelayer, 0n)]),
    ];
    expect(wrong(all, { does: 'allow', to: 'nothing' }, view)).toBeNull();
    // Whatever is still allowed has to be in it. Where nothing is, there is nothing to send.
    for (const i of all.keys())
      expect(
        wrong(
          all.filter((_, n) => n !== i),
          { does: 'allow', to: 'nothing' },
          view,
        ),
        `${i}`,
      ).toBe('missing');
    expect(wrong([], { does: 'allow', to: 'nothing' }, empty)).toBeNull();
    const high = { ...view, balances: view.balances.map((b) => (b.token === USDC.address ? { ...b, planApproval: 'high' as const } : b)) };
    expect(wrong([right[0]!], { does: 'allow', to: 'needed' }, high)).toBe('missing');
    expect(wrong(right, { does: 'allow', to: 'needed' }, high)).toBeNull();
    for (const step of right)
      expect(wrong([step], { does: 'allow', to: 'nothing' }, { ...empty, balances: empty.balances })).toBe('changed');
    // The first is more than needed, but not to be nothing. The account lets less of the other be taken than is needed: there is nothing to take away.
    expect(wrong([none[0]!], { does: 'allow', to: 'needed' }, view)).toBe('changed');
    expect(wrong([none[1]!], { does: 'allow', to: 'needed' }, view)).toBe('other');
    // What another app may need is left as it is, and only "nothing" takes it away.
    const shared = { ...view, balances: view.balances.map((b) => ({ ...b, planApproval: 'shared' as const })) };
    expect(wrong(right, { does: 'allow', to: 'needed' }, shared)).toBe('other');
    expect(wrong([right[0]!, right[2]!], { does: 'allow', to: 'needed' }, shared)).toBeNull();
    expect(wrong([viaAccount([approve(USDC.address, poller, usdc('9'))])], { does: 'allow', to: 'needed' }, view)).toBe('other');
    expect(wrong([viaAccount([transferCall(USDC.address, { to: wallet, units: 1n })])], { does: 'allow', to: 'needed' }, view)).toBe(
      'other',
    );
  });

  // Catches: "take away what nothing needs" that lets more be taken than before.
  it('never lets more be taken than before, whatever the figures say', () => {
    const of = (more: Partial<WalletView['balances'][number]>): WalletView => ({
      ...view,
      balances: view.balances.map((b) => (b.token === USDC.address ? { ...b, ...more } : b)),
    });
    const act: Act = { does: 'allow', to: 'needed' };
    // The page itself says that more is needed. This is still the button that takes away.
    const short = of({ allowedForOrders: '5', allowedForPlans: '5', allowedFromAccount: '5', planApproval: 'low', orderApproval: 'low' });
    expect(wrong([allows(USDC.address, vaultRelayer, usdc('7'), usdc('5'))], act, short)).toBe('other');
    expect(wrong([allows(USDC.address, poller, usdc('8'), usdc('5'))], act, short)).toBe('other');
    expect(wrong([viaAccount([approve(USDC.address, vaultRelayer, usdc('9'))])], act, short)).toBe('other');
    // The page says it's too much, and the network that it's less by now: then the figure would raise it.
    const high = of({ allowedForPlans: '10', planApproval: 'high' });
    expect(wrong([allows(USDC.address, poller, usdc('8'), usdc('10'))], act, high)).toBeNull();
    expect(wrong([allows(USDC.address, poller, usdc('8'), usdc('2'))], act, high)).toBe('changed');
    expect(wrong([allows(USDC.address, poller, usdc('8'), usdc('8'))], act, high)).toBe('changed');
  });

  // Catches: an order of another app that lives on the same permission, dead because one of ours set it anew; or a sum on top that nobody allows now.
  it('puts a new signed order on top of what another app may need, and leaves one without a limit alone', () => {
    const act: Act = { does: 'order', token: USDC.address, units: usdc('100') };
    const none = madeWallet(running, { orders: [] });
    const of = (allowed: string, how: 'shared' | 'high' | 'right'): WalletView => ({
      ...none,
      balances: none.balances.map((b) => (b.token === USDC.address ? { ...b, allowedForOrders: allowed, orderApproval: how } : b)),
    });
    const sets = (units: string, before: string) => [allows(USDC.address, vaultRelayer, usdc(units), usdc(before))];
    expect(wrong(sets('600', '500'), act, of('500', 'shared'))).toBeNull();
    expect(wrong(sets('100', '500'), act, of('500', 'shared'))).toBe('changed');
    expect(wrong([], act, of('500', 'shared'))).toBe('missing');
    // The wallet allows less than the page was told. What would go on top of that isn't there.
    expect(wrong(sets('600', '50'), act, of('500', 'shared'))).toBe('changed');
    // What our own orders left is set right, as before.
    expect(wrong(sets('100', '500'), act, of('500', 'high'))).toBeNull();
    expect(wrong(sets('600', '500'), act, of('500', 'high'))).toBe('changed');
    const boundless = of(String(1n << 255n), 'shared');
    expect(wrong([], act, boundless)).toBeNull();
    expect(wrong([allows(USDC.address, vaultRelayer, usdc('100'), 1n << 255n)], act, boundless)).toBe('other');
  });
  // Catches: the way down that goes up, or below what the orders on the page still take.
  it('cuts a permission only to what the orders on the page take', () => {
    const act: Act = { does: 'cut', token: USDC.address, of: 'plans', units: usdc('1100') };
    const sets = (units: string, before = '1600') => [allows(USDC.address, poller, usdc(units), usdc(before))];
    expect(wrong(sets('1100'), act, running)).toBeNull();
    expect(wrong(sets('1100', '500'), act, running)).toBe('changed');
    expect(wrong(sets('1000'), act, running)).toBe('changed');
    expect(wrong(sets('1000'), { ...act, units: usdc('1000') }, running)).toBe('changed');
    expect(wrong([], act, running)).toBe('missing');
    expect(wrong([allows(USDC.address, vaultRelayer, usdc('1100'), usdc('1600'))], act, running)).toBe('other');
  });

  // Catches: more allowed than the person read, for something else, or in place of a permission that isn't there any more.
  it('allows again only the one figure that was read, upwards, for the one contract', () => {
    // A weekly buy that can still take 1,100 dollars, and a signed order over 500.
    const act: Act = { does: 'raise', token: USDC.address, of: 'plans', units: usdc('1100') };
    const signed = { ...EXAMPLES.orders.limit, state: 'open' as const, sellToken: USDC.address, sellAmount: '500' };
    const page = madeWallet(running, { orders: [signed] });
    const raise = (units: string, before = '5', spender: Address = poller) => allows(USDC.address, spender, usdc(units), usdc(before));
    expect(wrong([raise('1100')], act, page)).toBeNull();
    expect(wrong([raise('500', '0', vaultRelayer)], { ...act, of: 'orders', units: usdc('500') }, page)).toBeNull();
    const all: [Step[], 'other' | 'changed' | 'missing'][] = [
      [[], 'missing'],
      [[raise('1101')], 'changed'],
      [[raise('1099')], 'changed'],
      [[raise('1100', '1100')], 'changed'],
      [[raise('1100', '1200')], 'changed'],
      [[raise('1100', '5', vaultRelayer)], 'other'],
      [[raise('1100', '5', NOBODY)], 'other'],
      [[raise('1100'), raise('1100')], 'other'],
      [[raise('1100'), allows(USDC.address, vaultRelayer, 1n)], 'other'],
      [[{ ...raise('1100'), onlyIf: null }], 'other'],
      [[allows(WETH.address, poller, usdc('1100'))], 'other'],
      [[viaAccount([approve(USDC.address, vaultRelayer, usdc('1100'))])], 'other'],
    ];
    for (const [i, [given, how]] of all.entries()) expect(wrong(given, act, page), `${i}`).toBe(how);
    // Any other figure than what the orders on the page take is no figure to allow, also when the service names it as needed.
    const more = { ...page, balances: page.balances.map((b) => ({ ...b, neededForPlans: '9000' })) };
    expect(wrong([raise('9000')], { ...act, units: usdc('9000') }, more)).toBe('changed');
    // One that is over takes nothing any more. One that was called back and could still trade does.
    const of = (some: object) =>
      wrong([raise('500', '0', vaultRelayer)], { ...act, of: 'orders', units: usdc('500') }, { ...page, orders: [{ ...signed, ...some }] });
    expect(of({ state: 'expired' })).toBe('changed');
    expect(of({ state: 'cancelled', mayStillTrade: true })).toBeNull();
  });
});

describe('bringing money home', () => {
  const ended = madePlan({ ...weekly, state: 'stopped', stillTakes: '0', stillUses: '0' }, word(9n));
  const view: WalletView = {
    ...running,
    plans: [...running.plans, ended],
    balances: running.balances.map((b) => (b.token === USDC.address ? { ...b, account: '50', free: '50', home: 'free' } : b)),
  };
  const account = accountOf(view);
  const units = usdc('50');
  const inWallet = balanceCheck(NETWORK.ours.repeatOrder, { token: USDC.address, account: wallet, units: usdc('9400') });
  const check = [balanceCheck(NETWORK.ours.repeatOrder, { token: USDC.address, account, units }), inWallet];
  const ends = removeCall(ended.id as Hex);
  const home = transferCall(USDC.address, { to: wallet, units });
  const once = homeCall({ epoch: 3n, wallet, account });
  const act: Act = { does: 'bring home' };

  // Catches: "bring it back" that sends it somewhere else.
  it('goes to the wallet itself, all that waits, with the orders that ended', () => {
    expect(wrong([viaAccount([once, ...check, ends, home])], act, view)).toBeNull();
    const active = running.plans.find((p) => p.state === 'active' && p.sellToken === USDC.address)!;
    const all: [Call[], 'other' | 'changed'][] = [
      [[...check, ends, transferCall(USDC.address, { to: NOBODY, units })], 'other'],
      [[...check, ends, transferCall(USDC.address, { to: wallet, units: units - 1n })], 'changed'],
      [[...check, ends, transferCall(USDC.address, { to: wallet, units: units + 1n })], 'changed'],
      [[...check, ends, { ...home, callData: `${home.callData}00` }], 'other'],
      [
        [
          balanceCheck(NETWORK.ours.repeatOrder, { token: USDC.address, account, units: 1n }),
          inWallet,
          ends,
          transferCall(USDC.address, { to: wallet, units: 1n }),
        ],
        'changed',
      ],
      [[ends, home], 'other'],
      [[...check, ends, home, ...check, ends, home], 'other'],
      [[...check, ends, home, transferCall(WETH.address, { to: NOBODY, units: 1n })], 'other'],
      [[...check, ends, removeCall(active.id as Hex), home], 'other'],
      [[...check, ends, approve(USDC.address, NOBODY, units), home], 'other'],
      [[...check, ends, home, { target: NOBODY, callData: '0x12345678' }], 'other'],
      [[...check, ends], 'other'],
      [[check[0]!, ends, home], 'other'],
      [[check[1]!, ends, home], 'other'],
      [[check[1]!, check[0]!, ends, home], 'other'],
    ];
    for (const [i, [calls, how]] of all.entries()) expect(wrong([viaAccount([once, ...calls])], act, view), `${i}`).toBe(how);
    expect(wrong([viaAccount([once, ...check, ends, home]), viaAccount([once, ...check, ends, home])], act, view)).toBe('other');
    // Without the number that makes it good for one time, or with one of an order.
    const ofAnOrder = revokeCall({ handler: NETWORK.ours.stopOrder, salt: word(1n) }, { epoch: 3n, wallet, account });
    for (const calls of [
      [...check, ends, home],
      [...check, once, ends, home],
      [ofAnOrder, ...check, ends, home],
      [once, once, ...check, ends, home],
      [once],
    ])
      expect(wrong([viaAccount(calls)], act, view)).toBe('other');
    // Of what the page doesn't offer nobody read which orders end with it.
    const kept = { ...view, balances: view.balances.map((b) => ({ ...b, home: 'order' as const })) };
    expect(wrong([viaAccount([once, ...check, ends, home])], act, kept)).toBe('changed');
    // Another order still needs some of it. That part stays, and the page has said how much comes.
    const partly = { ...view, balances: view.balances.map((b) => (b.token === USDC.address ? { ...b, free: '20' } : b)) };
    const some = transferCall(USDC.address, { to: wallet, units: usdc('20') });
    expect(wrong([viaAccount([once, ...check, ends, some])], act, partly)).toBeNull();
    expect(wrong([viaAccount([once, ...check, ends, home])], act, partly)).toBe('changed');
    // Once the account lets CoW take less than one part, that order can't trade, and the page says so. It ends with the way home.
    const dead = { ...view, balances: view.balances.map((b) => ({ ...b, allowedFromAccount: '0' })) };
    expect(wrong([viaAccount([once, ...check, ends, removeCall(active.id as Hex), home])], act, dead)).toBeNull();
    expect(wrong([viaAccount([once, ...check, ends, home])], act, dead)).toBe('missing');
  });

  // Catches: money that goes home without ending the orders it was for, so that one of them wakes when the network takes a block back.
  it('ends by name the orders that could still wake, and no other', () => {
    const states: [Partial<PlanView>, boolean][] = [
      [{ state: 'stopped', settled: false, canStop: false }, true],
      [{ state: 'stopped', settled: false, canStop: true }, true],
      [{ state: 'stopped', settled: true, canStop: true }, true],
      [{ state: 'finished', settled: true, canStop: true }, true],
      [{ state: 'stopped', settled: true, canStop: false }, false],
      [{ state: 'finished', settled: false, canStop: false }, false],
      [{ state: 'settling', settled: false, canStop: true }, false],
      [{ state: 'active', settled: false, canStop: true }, false],
    ];
    for (const [is, has] of states) {
      const now = { ...view, plans: [...running.plans, { ...ended, ...is }] };
      expect(wrong([viaAccount([once, ...check, ends, home])], act, now), JSON.stringify(is)).toBe(has ? null : 'other');
      expect(wrong([viaAccount([once, ...check, home])], act, now), JSON.stringify(is)).toBe(has ? 'missing' : null);
    }
    expect(wrong([viaAccount([once, ...check, ends, ends, home])], act, view)).toBe('other');
    const other = madePlan(ended, word(8n));
    const both = { ...view, plans: [...view.plans, other] };
    expect(wrong([viaAccount([once, ...check, removeCall(other.id as Hex), ends, home])], act, both)).toBeNull();
    expect(wrong([viaAccount([once, ...check, ends, home])], act, both)).toBe('missing');
    expect(wrong([viaAccount([once, ...check, ends, ends, home])], act, both)).toBe('missing');
  });

  it('brings all of it that the page offers', () => {
    const two = {
      ...view,
      balances: view.balances.map((b) =>
        b.token === WETH.address ? { ...b, account: '1', free: '1', home: 'free' as const } : { ...b, home: 'free' as const },
      ),
    };
    expect(wrong([viaAccount([once, ...check, ends, home])], act, two)).toBe('missing');
    const ether = [account, wallet].map((of) =>
      balanceCheck(NETWORK.ours.repeatOrder, {
        token: WETH.address,
        account: of,
        units: of === wallet ? parseUnits(two.balances[1]!.wallet, 18) : eth('1'),
      }),
    );
    expect(
      wrong([viaAccount([once, ...check, ends, home, ...ether, transferCall(WETH.address, { to: wallet, units: eth('1') })])], act, two),
    ).toBeNull();
  });

  it('nothing that can’t be read is sent', () => {
    const { steps } = placing('stop');
    for (const data of ['0x', '0xdeadbeef', steps[0]!.data] as Hex[])
      for (const to of [accounts, USDC.address, NOBODY, settlement])
        expect(wrong([{ label: '', to, data, value: '0', onlyIf: null }], act, view)).toBe('other');
    const odd = encodeFunctionData({ abi: parseAbi(['function increaseAllowance(address, uint256)']), args: [NOBODY, 1n] });
    expect(wrong([{ label: '', to: USDC.address, data: odd, value: '0', onlyIf: null }], act, view)).toBe('other');
  });
});

describe('what the service says of the orders that stand', () => {
  const account = accountOf(running);
  const act: Act = { does: 'plan', id: '0x', token: USDC.address, units: 0n, fee, handler: NOBODY, terms: () => '0x' };

  // Catches: a stop that is listed as something else, so that whoever ends or keeps it does so for the wrong reason.
  it('is what its number stands for, term by term', () => {
    const { stop } = EXAMPLES.plans;
    for (const plan of [weekly, stop]) {
      expect(provenPlan(plan, { wallet, account })).not.toBeNull();
      const others: Partial<PlanView>[] = [
        { id: word(1n) },
        { schedule: word(1n) },
        { params: { ...plan.params!, salt: word(1n) } },
        { params: undefined },
        { kind: plan.kind === 'stop' ? 'repeat' : 'stop' },
        { wallet: NOBODY },
        { account: NOBODY },
        { sellToken: plan.buyToken, buyToken: plan.sellToken },
        { sellPerPart: '0.5' },
        { atLeast: '0.0001' },
        { atLeast: null },
        { endsAt: plan.endsAt + 1 },
        { partsInAll: plan.partsInAll + 1 },
        plan.kind === 'stop' ? { trigger: '1801' } : { toleranceBps: 101 },
        // It takes more than all of it, or something although it is over or nothing is fetched for it.
        { stillTakes: '1201', stillUses: '1201' },
        { stillTakes: '2', stillUses: '1' },
        { state: 'stopped' },
        { schedule: null },
      ];
      for (const other of others) expect(provenPlan({ ...plan, ...other }, { wallet, account }), JSON.stringify(other)).toBeNull();
      expect(provenPlan({ ...plan, schedule: null, stillTakes: '0' }, { wallet, account })).not.toBeNull();
    }
  });

  // Catches: a permission for a million because the service says that much is needed, with nothing on the page that needs it.
  it('adds up to what it says they need, or no permission changes', () => {
    const order: Act = { does: 'order', token: USDC.address, units: usdc('100') };
    const sets = (units: string) => [allows(USDC.address, vaultRelayer, usdc(units), usdc('900'))];
    expect(wrong(sets('1000'), order, running)).toBeNull();
    const says = (more: Partial<WalletView['balances'][number]>): WalletView => ({
      ...running,
      balances: running.balances.map((b) => (b.token === USDC.address ? { ...b, ...more } : b)),
    });
    expect(wrong(sets('5100'), order, says({ neededForOrders: '5000' }))).toBe('changed');
    for (const more of [{ neededForPlans: '5000' }, { neededFromAccount: '5000' }])
      for (const [steps, one] of [
        [sets('1000'), order],
        [[allows(USDC.address, poller, usdc('5000'), usdc('1100'))], { ...act, units: usdc('100') }],
      ] as const)
        expect(wrong(steps, one, says(more)), JSON.stringify(more)).not.toBeNull();
    // Nor when one of them isn't what its number says.
    const other = { ...running, plans: running.plans.map((p) => (p.kind === 'stop' ? { ...p, trigger: '900' } : p)) };
    expect(wrong(sets('1000'), order, other)).toBe('changed');
    const end: Act = { does: 'end', plans: other.plans.filter((p) => p.kind === 'stop') };
    expect(wrong([viaAccount([removeCall(end.plans[0]!.id as Hex)])], end, other)).toBe('changed');
  });
});

describe('where all of it happens', () => {
  it('is the network, the contracts and the coins that are written down here', () => {
    const { desk } = EXAMPLES;
    expect(knownDesk(desk)).toBe(true);
    expect(knownDesk({ ...desk, contracts: { ...desk.contracts, stopOrder: null } })).toBe(true);
    expect(knownDesk({ ...desk, chainId: 1 })).toBe(false);
    for (const name of Object.keys(desk.contracts))
      expect(knownDesk({ ...desk, contracts: { ...desk.contracts, [name]: NOBODY } })).toBe(false);
    expect(knownDesk({ ...desk, tokens: [{ ...desk.tokens[0]!, address: NOBODY }] })).toBe(false);
    expect(knownDesk({ ...desk, tokens: [{ ...desk.tokens[0]!, decimals: 18 }] })).toBe(false);
    expect(knownDesk({ ...desk, tokens: [desk.tokens[0]!, { ...desk.tokens[1]!, symbol: 'USDC' }] })).toBe(false);
  });

  // Catches: a fee that is larger than ours, or that somebody else is paid, signed because the service said so.
  it('asks our own fee and nobody else’s', () => {
    const { desk } = EXAMPLES,
      { mostBps, recipient } = NETWORK.fee,
      of = (more: object) => knownDesk({ ...desk, fee: { ...desk.fee, ...more } });
    for (const ours of [{ bps: mostBps }, { bps: 1 }, { recipient: lower(recipient) }, { bps: 0, recipient: null }])
      expect(of(ours), JSON.stringify(ours)).toBe(true);
    for (const theirs of [
      { bps: mostBps + 1 },
      { bps: -1 },
      { bps: 0.5 },
      { recipient: NOBODY },
      { recipient: null },
      { bps: 0, recipient: NOBODY },
    ])
      expect(of(theirs), JSON.stringify(theirs)).toBe(false);
  });

  it('an order pays the wallet that signs it, with our fee and none of its own', () => {
    const order = orderOf({
      sellToken: USDC.address,
      buyToken: WETH.address,
      wallet,
      sellUnits: 1n,
      buyUnits: 2n,
      validTo: 3,
      appData: orderAppData(fee).hash,
    });
    expect(order).toMatchObject({ receiver: empty.wallet, feeAmount: '0', kind: 'sell', partiallyFillable: false });
    expect(orderUid(order, wallet).slice(66)).toBe(`${wallet.slice(2)}00000003`);
  });
});
