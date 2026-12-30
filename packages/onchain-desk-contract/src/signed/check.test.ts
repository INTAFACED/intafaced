import { encodeFunctionData, maxUint256, parseAbi, parseUnits, toHex, type Address, type Hex } from 'viem';
import { describe, expect, it } from 'vitest';
import { EXAMPLES } from '../examples.js';
import { NETWORK } from '../network.js';
import type { Step, WalletView } from '../schemas.js';
import { ACCOUNTS_ABI, TOKEN_ABI } from './abi.js';
import { knownDesk, placesRepeat, placesStop, wrongIn, type Act } from './check.js';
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
    expect(wrong([], act)).toBeNull();
    expect(wrong([allows(USDC.address, vaultRelayer, usdc('500'))], act)).toBeNull();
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
  const account = accountOf(running);
  const params = { handler: NETWORK.ours.repeatOrder, salt: SALT };
  const schedule = scheduleId({ funder: wallet, account, ...params });
  const plan = { ...running.plans.find((p) => p.kind === 'repeat')!, schedule };
  const act: Act = { does: 'end', plans: [plan] };
  const revoke = revokeCall(params, { epoch: 0n, wallet, account });

  it('takes out this one and lowers what may be taken', () => {
    const calls = [removeCall(plan.id as Hex), revoke, approve(USDC.address, vaultRelayer, 0n)];
    expect(wrong([viaAccount(calls), allows(USDC.address, poller, 0n, usdc('1100'))], act, running)).toBeNull();
    expect(wrong([], act, running)).toBeNull();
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
      [[viaAccount([revoke, approve(USDC.address, vaultRelayer, maxUint256)])], 'changed'],
      [[viaAccount([revoke, approve(WETH.address, vaultRelayer, 0n)])], 'other'],
      [[viaAccount([revoke, approve(USDC.address, poller, 0n)])], 'other'],
      [[allows(USDC.address, poller, usdc('1100'), usdc('1100'))], 'other'],
      [[allows(USDC.address, vaultRelayer, 0n, usdc('500'))], 'other'],
      [[allows(WETH.address, poller, 0n, eth('1'))], 'other'],
    ];
    for (const [i, [given, how]] of all.entries()) expect(wrong(given, act, running), `${i}`).toBe(how);
    // Without the number that the service names, nobody can say whose money it switches off.
    expect(wrong([viaAccount([revoke])], { does: 'end', plans: [{ ...plan, schedule: null }] }, running)).toBe('other');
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
    expect(wrong([], rule)).toBe('other');
  });
});

describe('setting permissions right', () => {
  const view: WalletView = {
    ...running,
    balances: running.balances.map((b) => ({ ...b, neededForOrders: '7', neededForPlans: '8', neededFromAccount: '9' })),
  };
  it('sets each to the figure on the page, or to nothing', () => {
    const right = [
      allows(USDC.address, vaultRelayer, usdc('7')),
      allows(USDC.address, poller, usdc('8')),
      viaAccount([approve(USDC.address, vaultRelayer, usdc('9'))]),
    ];
    const none = [allows(USDC.address, vaultRelayer, 0n), viaAccount([approve(WETH.address, vaultRelayer, 0n)])];
    expect(wrong(right, { does: 'allow', to: 'needed' }, view)).toBeNull();
    expect(wrong(none, { does: 'allow', to: 'nothing' }, view)).toBeNull();
    for (const step of right) expect(wrong([step], { does: 'allow', to: 'nothing' }, view)).toBe('changed');
    for (const step of none) expect(wrong([step], { does: 'allow', to: 'needed' }, view)).toBe('changed');
    expect(wrong([viaAccount([approve(USDC.address, poller, usdc('9'))])], { does: 'allow', to: 'needed' }, view)).toBe('other');
    expect(wrong([viaAccount([transferCall(USDC.address, { to: wallet, units: 1n })])], { does: 'allow', to: 'needed' }, view)).toBe(
      'other',
    );
  });
});

describe('bringing money home', () => {
  const ended = { ...running.plans[0]!, id: word(9n), state: 'stopped' as const, sellToken: USDC.address };
  const view: WalletView = {
    ...running,
    plans: [...running.plans, ended],
    balances: running.balances.map((b) => (b.token === USDC.address ? { ...b, account: '50', free: '50' } : b)),
  };
  const account = accountOf(view);
  const units = usdc('50');
  const check = balanceCheck(NETWORK.ours.repeatOrder, { token: USDC.address, account, units });
  const home = transferCall(USDC.address, { to: wallet, units });
  const once = homeCall({ epoch: 3n, wallet, account });
  const act: Act = { does: 'bring home' };

  // Catches: "bring it back" that sends it somewhere else.
  it('goes to the wallet itself, all that waits, with the orders that ended', () => {
    expect(wrong([viaAccount([once, check, home])], act, view)).toBeNull();
    expect(wrong([viaAccount([once, check, removeCall(ended.id as Hex), home])], act, view)).toBeNull();
    const active = running.plans.find((p) => p.state === 'active' && p.sellToken === USDC.address)!;
    const all: [Call[], 'other' | 'changed'][] = [
      [[check, transferCall(USDC.address, { to: NOBODY, units })], 'other'],
      [[check, transferCall(USDC.address, { to: wallet, units: units - 1n })], 'changed'],
      [[check, transferCall(USDC.address, { to: wallet, units: units + 1n })], 'changed'],
      [[check, { ...home, callData: `${home.callData}00` }], 'other'],
      [
        [
          balanceCheck(NETWORK.ours.repeatOrder, { token: USDC.address, account, units: 1n }),
          transferCall(USDC.address, { to: wallet, units: 1n }),
        ],
        'changed',
      ],
      [[home], 'other'],
      [[check, home, check, home], 'other'],
      [[check, home, transferCall(WETH.address, { to: NOBODY, units: 1n })], 'other'],
      [[check, removeCall(active.id as Hex), home], 'other'],
      [[check, approve(USDC.address, NOBODY, units), home], 'other'],
      [[check, home, { target: NOBODY, callData: '0x12345678' }], 'other'],
      [[check], 'other'],
    ];
    for (const [i, [calls, how]] of all.entries()) expect(wrong([viaAccount([once, ...calls])], act, view), `${i}`).toBe(how);
    expect(wrong([viaAccount([once, check, home]), viaAccount([once, check, home])], act, view)).toBe('other');
    // Without the number that makes it good for one time, or with one of an order.
    const ofAnOrder = revokeCall({ handler: NETWORK.ours.stopOrder, salt: word(1n) }, { epoch: 3n, wallet, account });
    for (const calls of [[check, home], [check, once, home], [ofAnOrder, check, home], [once, once, check, home], [once]])
      expect(wrong([viaAccount(calls)], act, view)).toBe('other');
    // Another order still needs some of it. That part stays, and the page has said how much comes.
    const partly = { ...view, balances: view.balances.map((b) => (b.token === USDC.address ? { ...b, free: '20' } : b)) };
    const some = transferCall(USDC.address, { to: wallet, units: usdc('20') });
    expect(wrong([viaAccount([once, check, some])], act, partly)).toBeNull();
    expect(wrong([viaAccount([once, check, home])], act, partly)).toBe('changed');
    // Once the account lets CoW take less than one part, that order can't trade, and the page says so. It ends with the way home.
    const dead = { ...view, balances: view.balances.map((b) => ({ ...b, allowedFromAccount: '0' })) };
    expect(wrong([viaAccount([once, check, removeCall(active.id as Hex), home])], act, dead)).toBeNull();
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
