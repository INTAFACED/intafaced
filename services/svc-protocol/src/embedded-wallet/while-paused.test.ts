import { FreezeUnanswered, SignInUnanswered, type Pause } from '@intafaced/feature-kit';
import { NETWORK } from '@intafaced/onchain-desk-contract';
import { SETTLEMENT_ABI } from '@intafaced/onchain-desk-contract/signed';
import { encodeFunctionData, maxUint256, parseAbi, zeroAddress, type Hex } from 'viem';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FRESH_MS, whilePaused, type Act, type Transaction } from './while-paused.js';

const [ME, OTHER, SESSION, KEEPER, COIN, SHOP, MINE] = [
  '44444444-4444-4444-8444-444444444444',
  '55555555-5555-4555-8555-555555555555',
  '5e551011-0000-4000-8000-000000000001',
  '0x00000000000000000000000000000000000A11cE',
  '0x0000000000000000000000000000000000005dc0',
  '0x0000000000000000000000000000000000000077',
  '0x0000000000000000000000000000000000000044',
] as const;
const [BEGAN, BEFORE, SINCE] = ['12:00', '11:59', '12:01'].map((at) => new Date(`2026-12-31T${at}:00Z`)) as [Date, Date, Date];

let pause: Pause | 'nobody can say';
let signIn: { userId: string; isOpen: boolean; since: string } | null | 'nobody can say';
let now: number;
const tightens = vi.fn(async ({ data }: { data: string }) => data === '0x57');
const keptBack = vi.fn(async (): Promise<'frozen' | null> => null);
const pays = vi.fn(async (): Promise<'off' | 'over day' | null> => null);
const deps = {
  pauses: {
    paused: async () => {
      if (pause === 'nobody can say') throw new FreezeUnanswered('no answer');
      return pause;
    },
  },
  signIns: {
    signInOf: async (sessionId: string) => {
      if (signIn === 'nobody can say') throw new SignInUnanswered('no answer');
      return sessionId === SESSION ? signIn : null;
    },
  },
  now: () => now,
  isCoin: ({ chainId, token }: { chainId: number; token: string }) => chainId === 84_532 && token === COIN,
  keeperOn: (chainId: number) => (chainId === 84_532 ? KEEPER : undefined),
  tightens,
  keptBack,
  pays,
};
const asks = (act: Act, ticketAt: Date | null = SINCE) => whilePaused(deps)(ME, act, ticketAt && { at: ticketAt, sessionId: SESSION });
beforeEach(() => {
  pause = { now: false, changedAt: null };
  signIn = { userId: ME, isOpen: true, since: BEGAN.toISOString() };
  now = SINCE.getTime();
  keptBack.mockReset().mockResolvedValue(null);
  pays.mockReset().mockResolvedValue(null);
});

const abi = parseAbi([
  'function transfer(address, uint256)',
  'function approve(address, uint256)',
  'function executeOwnHooks((address target, uint256 value, bytes callData, bool allowFailure, bool isDelegateCall)[], bytes32, uint256)',
]);
const goes = (more: Partial<Transaction>): Act => ({
  is: 'transaction',
  chainId: 84_532,
  from: MINE,
  to: COIN,
  value: '0x0',
  data: '0x',
  nonce: 7,
  ...more,
});
const field = (all: string) => all.split(',').map((one) => ({ type: one.split(' ')[0]!, name: one.split(' ')[1]! }));
const withTypes = (primaryType: string, types: Readonly<Record<string, unknown>>): Act => ({
  is: 'typed',
  from: `0x${'44'.repeat(20)}`,
  primaryType,
  types,
  domain: {},
  message: {},
});
const typed = (primaryType: string, fields: string): Act => withTypes(primaryType, { [primaryType]: field(fields) });
/** An order's number ends with whose it is and its last second. */
const endOrder = (of: Hex): Hex =>
  encodeFunctionData({ abi: SETTLEMENT_ABI, functionName: 'invalidateOrder', args: [`0x${'ab'.repeat(32)}${of.slice(2)}6b49d200`] });
/** It goes to the contract that fills the order, on the network that it is on. */
const ends = (of: Hex, more: Partial<Transaction> = {}): Act =>
  goes({ chainId: NETWORK.chainId, to: NETWORK.cow.settlement, data: endOrder(of), ...more });
const approve = (units: bigint, who: Hex = SHOP): Hex => encodeFunctionData({ abi, functionName: 'approve', args: [who, units] });

/** One for every road on which money, or a right to it, leaves a wallet in the app. */
const GIVES: Readonly<Record<string, Act>> = {
  'the network’s own coin to an address': goes({ to: SHOP, value: '0x1' }),
  'a dollar to a person, an address, Spending or trading': goes({
    data: encodeFunctionData({ abi, functionName: 'transfer', args: [SHOP, 1n] }),
  }),
  'a right to fetch a coin': goes({ data: approve(1n) }),
  'a right to fetch all of a coin': goes({ data: approve(maxUint256) }),
  'an order, a repeat or a stop through the account for orders': goes({
    to: SHOP,
    data: encodeFunctionData({ abi, functionName: 'executeOwnHooks', args: [[], `0x${'1'.repeat(64)}`, 1n] }),
  }),
  'a payment to a person': typed(
    'TransferWithAuthorization',
    'address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce',
  ),
  'money into a link': typed(
    'ReceiveWithAuthorization',
    'address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce',
  ),
  'an order': typed('Order', 'address sellToken,address buyToken,address receiver'),
  'a right by signature': typed('Permit', 'address owner,address spender,uint256 value,uint256 nonce,uint256 deadline'),
  'a savings plan': typed('SavingsPlan', 'address person,address runner'),
  'a key that trades for them': typed('HyperliquidTransaction:ApproveAgent', 'string hyperliquidChain,address agentAddress'),
  'somebody else’s way back in': typed('Recover', 'address account,address newOwner'),
  'their word for who owns another account': typed('StandWithOwner', 'address account,uint256 claim,uint256 deadline'),
  'any sentence': { is: 'message', bytes: 5 },
  'its key': { is: 'key' },
};
const ACTION = field('string venue,string owner,string subAccount,string signer,string signerRole,string kind,string payload,string nonce');
/** One order that only closes, as the practice exchange takes it from the wallet itself. */
const closes = (over: Readonly<Record<string, unknown>> = {}, kind = 'place_order'): Act => ({
  is: 'typed',
  from: MINE,
  domain: { name: 'INTAFACED Practice', version: '1', chainId: 421_614 },
  primaryType: 'Action',
  types: { Action: ACTION },
  message: {
    venue: 'practice',
    owner: MINE,
    subAccount: '',
    signer: MINE,
    signerRole: 'owner',
    kind,
    nonce: '1',
    payload: JSON.stringify({
      kind: 'place_order',
      symbol: 'BTC-PERP',
      side: 'sell',
      type: 'market',
      amount: '0.5',
      price: '60000',
      timeInForce: 'IOC',
      reduceOnly: true,
      clientOrderKey: 'close:1',
      builderFee: null,
      expiresAfter: String(SINCE.getTime() + 300_000),
      ...over,
    }),
  },
});
// Catches: a freeze that traps somebody in a trade that loses, and a hole in it that lets anything but that one order through.
describe('a trade that only closes', () => {
  beforeEach(() => void (pause = { now: true, changedAt: BEGAN }));
  it('is signed while the account is frozen, for whoever signed in since', async () => {
    expect(await asks(closes())).toBeNull();
    expect(await asks(closes(), BEFORE)).toBe('old ticket');
    signIn = { userId: ME, isOpen: false, since: BEGAN.toISOString() };
    expect(await asks(closes())).toBe('signed out');
    signIn = { userId: OTHER, isOpen: true, since: BEGAN.toISOString() };
    expect(await asks(closes())).toBe('signed out');
  });
  it('stays where nobody can say whose account it is, or whether it is frozen', async () => {
    signIn = 'nobody can say';
    expect(await asks(closes())).toBe('unanswered');
    signIn = { userId: ME, isOpen: true, since: BEGAN.toISOString() };
    pause = 'nobody can say';
    expect(await asks(closes())).toBe('unanswered');
  });
  // Catches: an order that waits and fills in an account that its owner froze, because nobody could take it back.
  it('and so are waiting orders that are taken back', async () => {
    const orders = [{ symbol: 'BTC-PERP', venueClientOrderId: `0x${'1'.repeat(32)}` }];
    const back = (until: number): Act => {
      const act = closes({}, 'cancel_orders');
      const payload = JSON.stringify({ kind: 'cancel_orders', orders, expiresAfter: String(until) });
      return act.is === 'typed' ? { ...act, message: { ...act.message, payload } } : act;
    };
    expect(await asks(back(SINCE.getTime() + 300_000))).toBeNull();
    expect(await asks(back(SINCE.getTime() + 86_400_000))).toBe('frozen');
    pause = 'nobody can say';
    expect(await asks(back(SINCE.getTime() + 300_000))).toBe('unanswered');
  });
  // Catches: a freeze that leaves a copied trade open with nobody able to close it, and a hole beside it for the money or the stop that lie there.
  it('is signed for what a copy of theirs holds in an account beside, and nothing else is there', async () => {
    const beside = (act: Act, more: object = {}): Act =>
      act.is === 'typed' ? { ...act, message: { ...act.message, subAccount: `0x${'be'.repeat(20)}`, ...more } } : act;
    expect(await asks(beside(closes()))).toBeNull();
    expect(await asks(beside(closes()), BEFORE)).toBe('old ticket');
    const orders = [{ symbol: 'BTC-PERP', venueClientOrderId: `0x${'1'.repeat(32)}` }];
    const until = String(SINCE.getTime() + 300_000);
    for (const one of [
      closes({ reduceOnly: false }),
      closes({ timeInForce: 'GTC' }),
      closes({ expiresAfter: String(SINCE.getTime() + 86_400_000) }),
    ])
      expect(await asks(beside(one))).toBe('frozen');
    for (const [kind, payload] of [
      ['cancel_orders', { kind: 'cancel_orders', orders, expiresAfter: until }],
      ['sub_account_transfer', { kind: 'sub_account_transfer', direction: 'out_of_sub_account', amount: '1', expiresAfter: until }],
    ] as const)
      expect(await asks(beside(closes({}, kind), { payload: JSON.stringify(payload) }))).toBe('frozen');
    expect(await asks(beside(closes(), { owner: SHOP }))).toBe('frozen');
    pause = 'nobody can say';
    expect(await asks(beside(closes()))).toBe('unanswered');
  });
  it('is the only order: one that opens, rests, waits, lasts longer or names another wallet stays', async () => {
    const day = String(SINCE.getTime() + 86_400_000);
    const trigger = { price: '59000', source: 'mark', role: 'stop_loss' };
    for (const over of [{ reduceOnly: false }, { timeInForce: 'GTC' }, { trigger }, { expiresAfter: day }, { expiresAfter: undefined }])
      expect(await asks(closes(over))).toBe('frozen');
    expect(await asks({ ...closes(), from: SHOP } as Act)).toBe('frozen');
    expect(await asks({ ...closes(), domain: {} } as Act)).toBe('frozen');
  });
});

/** These only take back. */
const BACK: Readonly<Record<string, Act>> = {
  'a right to fetch a coin ends': goes({ data: approve(0n) }),
  'nobody has a right to a thing any more': goes({ to: SHOP, data: approve(0n, zeroAddress) }),
  'a signed payment': typed('CancelAuthorization', 'address authorizer,bytes32 nonce'),
  'the money in a link': typed('TakeBack', 'bytes32 link'),
  'a savings plan': typed('StopSavings', 'address person,uint256 number'),
  'a card': typed('EndCard', 'bytes32 cardId'),
  'an order that whoever has it could still fill': ends(MINE),
  'an order that waits': typed('OrderCancellations', 'bytes[] orderUids'),
};

// Catches: money that leaves a wallet we made although its person has frozen everything, on any road.
describe.each(Object.entries(GIVES))('%s', (_, act) => {
  it('is signed while the account is open, and stays while it is paused or nobody can say', async () => {
    expect(await asks(act)).toBeNull();
    pause = { now: true, changedAt: BEGAN };
    expect(await asks(act)).toBe('frozen');
    expect(await asks(act, null)).toBe('frozen');
    pause = 'nobody can say';
    expect(await asks(act)).toBe('unanswered');
    pause = { now: false, changedAt: BEGAN };
    expect(await asks(act)).toBeNull();
  });
  // Catches: whoever got in before the freeze and goes on with what they kept once it is over.
  it('isn’t signed for a ticket from before the pause, nor from during it once it is over', async () => {
    pause = { now: true, changedAt: BEGAN };
    expect(await asks(act, BEFORE)).toBe('old ticket');
    pause = { now: false, changedAt: BEGAN };
    expect(await asks(act, BEFORE)).toBe('old ticket');
    expect(await asks(act, BEGAN)).toBe('old ticket');
    // A passkey is there each time anew. The key takes a sign-in beside it.
    expect(await asks(act, null)).toBe(act.is === 'key' ? 'sign in again' : null);
  });
  // Catches: a ticket that goes on working after its person signed out, there or everywhere, or set a new password.
  it('isn’t signed for a sign-in that has ended, that is somebody else’s, or that nobody can say anything about', async () => {
    if (signIn === null || signIn === 'nobody can say') throw new Error('nobody is signed in');
    const mine = signIn;
    for (const gone of [{ ...mine, isOpen: false }, { ...mine, userId: OTHER }, null]) {
      signIn = gone;
      expect(await asks(act)).toBe('signed out');
    }
    signIn = 'nobody can say';
    expect(await asks(act)).toBe('unanswered');
    signIn = mine;
    expect(await asks(act)).toBeNull();
  });
});

describe.each(Object.entries(BACK))('taken back: %s', (_, act) => {
  it('goes at any time, and only for whoever is signed in now', async () => {
    for (const now of [
      { now: true, changedAt: BEGAN },
      { now: false, changedAt: null },
    ] as const) {
      pause = now;
      expect(await asks(act)).toBeNull();
    }
    pause = { now: true, changedAt: BEGAN };
    expect(await asks(act, BEFORE)).toBe('old ticket');
    signIn = null;
    expect(await asks(act)).toBe('signed out');
  });
  // Catches: something signed with a ticket from before a freeze, or after its person signed out, because nobody could say so just then.
  it('waits for the word on a ticket, and never where the passkey itself asks', async () => {
    pause = 'nobody can say';
    expect([await asks(act), await asks(act, null)]).toEqual(['unanswered', null]);
    [pause, signIn] = [{ now: true, changedAt: BEGAN }, 'nobody can say'];
    expect([await asks(act), await asks(act, null)]).toEqual(['unanswered', null]);
  });
});

// Catches: the key given to whoever finds a page that somebody left open.
it('its key goes only right after signing in, and never while the account is paused', async () => {
  const key: Act = { is: 'key' };
  now = BEGAN.getTime() + FRESH_MS;
  expect(await asks(key)).toBeNull();
  now += 1;
  expect(await asks(key)).toBe('sign in again');
  expect(await asks({ is: 'message', bytes: 5 })).toBeNull();
  pause = { now: true, changedAt: BEGAN };
  expect(await asks(key)).toBe('frozen');
});

// Catches: something that gives money away under the name of something that takes it back.
it.each<[string, Act]>([
  ['with coins beside it', goes({ data: approve(0n), value: '0x1' })],
  ['for a little', goes({ data: approve(1n) })],
  // There 0 can be the name of a thing that this hands over.
  ['of something that nobody here knows', goes({ to: SHOP, data: approve(0n) })],
  ['of the same address on another network', goes({ chainId: 1, data: approve(0n) })],
  ['with more behind it', goes({ data: `${approve(0n)}00` })],
  ['with something in the address', goes({ data: `0x095ea7b3${'1'.repeat(64)}${'0'.repeat(64)}` })],
  ['of another kind', goes({ data: `0xa9059cbb${approve(0n).slice(10)}` })],
  ['to another contract, by the name of ending an order', ends(MINE, { to: SHOP })],
  ['to that address on another network', ends(MINE, { chainId: 1 })],
  ['of an order that somebody else signed', ends(SHOP)],
  ['of an order, with coins beside it', ends(MINE, { value: '0x1' })],
  ['of an order, with more behind it', ends(MINE, { data: `${endOrder(MINE)}00` })],
  ['with other fields', typed('TakeBack', 'address to,uint256 value')],
  ['with one field more', typed('CancelAuthorization', 'address authorizer,bytes32 nonce,address to')],
  ['without its fields', withTypes('TakeBack', {})],
  ['with fields that aren’t any', withTypes('TakeBack', { TakeBack: [null] })],
  ['by the name of something every object has', withTypes('constructor', { constructor: [] })],
])('something that looks like taking back, %s, stays', async (_, act) => {
  pause = { now: true, changedAt: BEGAN };
  expect(await asks(act)).toBe('frozen');
});

// Catches: a payment that counts for the day although it was never signed, and one that is signed without the count being asked.
it('asks last what its person said about payments, and only for what would be signed otherwise', async () => {
  const payment = goes({ to: SHOP, value: '0x1' });
  pays.mockResolvedValueOnce('over day');
  expect(await asks(payment)).toBe('over day');
  expect(pays).toHaveBeenLastCalledWith(ME, payment);
  pays.mockClear();
  pause = { now: true, changedAt: BEGAN };
  expect(await asks(payment)).toBe('frozen');
  pause = { now: false, changedAt: null };
  expect(await asks(goes({ data: approve(0n) }))).toBeNull();
  signIn = null;
  expect(await asks(payment)).toBe('signed out');
  expect(pays).not.toHaveBeenCalled();
});

describe('a loan on their own coins', () => {
  const [MINUTE, NOW] = [60_000, SINCE.getTime()];
  const said = { amount: '50.5', asset: 'USDC', kind: 'repay', moveKey: 'loan:1', changes: 1, expiresAfter: String(NOW + 5 * MINUTE) };
  const THERE = 'string venue,string owner,string subAccount,string signer,string signerRole,string kind,string payload,string nonce';
  const act = (more: Readonly<Record<string, unknown>> = {}, payload: unknown = said, fields = THERE): Act => ({
    is: 'typed',
    from: MINE,
    primaryType: 'Action',
    types: { Action: field(fields) },
    domain: { name: 'INTAFACED Practice', version: '1', chainId: 84_532 },
    message: {
      venue: 'intafaced-practice',
      owner: MINE,
      subAccount: '',
      signer: MINE,
      signerRole: 'owner',
      kind: 'repay',
      payload: typeof payload === 'string' ? payload : JSON.stringify(payload),
      nonce: String(NOW),
      ...more,
    },
  });
  const lending = (one: Act, at: Date | null = SINCE) => whilePaused({ ...deps, isLent: true })(ME, one, at && { at, sessionId: SESSION });

  it('can be paid back while the account is frozen, by whoever is signed in now, and only where something is lent', async () => {
    pause = 'nobody can say';
    expect([await lending(act()), await lending(act(), null)]).toEqual(['unanswered', null]);
    pause = { now: true, changedAt: BEGAN };
    expect([await lending(act()), await lending(act(), null)]).toEqual([null, null]);
    expect(pays).not.toHaveBeenCalled();
    expect(await asks(act())).toBe('frozen');
    expect(await lending(act(), BEFORE)).toBe('old ticket');
    signIn = null;
    expect(await lending(act())).toBe('signed out');
  });
  // Catches: money that leaves, or a new loan, by a signature that only looks like a pay-back.
  it.each<[string, Act]>([
    ['a new loan', act({ kind: 'borrow' }, { ...said, kind: 'borrow', behind: { asset: 'BTC', amount: '1' } })],
    ['one for a loan that nobody read', act({}, { ...said, changes: undefined })],
    ['money to an address', act({ kind: 'withdraw' }, { ...said, kind: 'withdraw', destination: SHOP })],
    ['a payment under its name', act({}, { ...said, kind: 'usd_send', destination: SHOP })],
    ['its words under another name', act({ kind: 'usd_send' })],
    ['a field nobody knows', act({}, { ...said, destination: SHOP })],
    ['an amount below nothing', act({}, { ...said, amount: '-1' })],
    ['somebody else’s account', act({ owner: SHOP })],
    ['somebody else who signs', act({ signer: SHOP })],
    ['a key that trades for them', act({ signerRole: 'agent' })],
    ['an account below theirs', act({ subAccount: SHOP })],
    ['words that aren’t any', act({}, 'repay')],
    ['nothing in them', act({}, 'null')],
    ['other signed fields', act({}, said, `${THERE},address to`)],
    ['fewer signed fields', act({}, said, 'string kind,string payload')],
    ['another act', { ...act(), primaryType: 'Permit' } as Act],
    ['words for another program', { ...act(), domain: { name: 'Another exchange', version: '1', chainId: 84_532 } } as Act],
    [
      'words for a contract',
      { ...act(), domain: { name: 'INTAFACED Practice', version: '1', chainId: 84_532, verifyingContract: SHOP } } as Act,
    ],
    ['words for a real network', { ...act(), domain: { name: 'INTAFACED Practice', version: '1', chainId: 1 } } as Act],
    ['another exchange', act({ venue: 'hyperliquid' })],
    ['another coin', act({}, { ...said, asset: 'BTC' })],
    ['a signed field more', act({ to: SHOP })],
    ['another form beside it', { ...act(), types: { Action: field(THERE), Permit: field('address owner') } } as Act],
    ['one that never ends', act({}, { ...said, expiresAfter: undefined })],
    ['one that ends tomorrow', act({}, { ...said, expiresAfter: String(NOW + 24 * 60 * MINUTE) })],
    ['one with a number for later', act({ nonce: String(NOW + 23 * 60 * MINUTE) })],
    ['one with a number from before', act({ nonce: String(NOW - 23 * 60 * MINUTE) })],
    ['a number that isn’t any', act({ nonce: 'now' })],
  ])('%s stays while the account is frozen', async (_, one) => {
    pause = { now: true, changedAt: BEGAN };
    expect(await lending(one)).toBe('frozen');
  });
});

describe('protected money', () => {
  const other = goes({ to: KEEPER.toLowerCase(), data: '0x1234' });
  const stop = goes({ to: KEEPER.toLowerCase(), data: '0x57' });
  // Catches: an account left to somebody whose wallet is frozen, taken over with that wallet by whoever has it open.
  it('gets only what tightens it from a wallet that is paused, or of which nobody can say it', async () => {
    for (const [now, why] of [
      [{ now: true, changedAt: BEGAN }, 'frozen'],
      ['nobody can say', 'unanswered'],
    ] as const) {
      pause = now;
      keptBack.mockClear();
      expect(await asks(other, null)).toBe(why);
      expect(await asks(other)).toBe(why);
      tightens.mockRejectedValueOnce(new Error('no answer'));
      expect(await asks(stop, null)).toBe(why);
      expect([keptBack, pays].map((one) => one.mock.calls.length)).toEqual([0, 0]);
      expect(await asks(stop, null)).toBeNull();
      expect(keptBack).toHaveBeenLastCalledWith(ME, stop);
      keptBack.mockResolvedValueOnce('frozen');
      expect(await asks(stop, null)).toBe('frozen');
      pays.mockClear();
    }
    pause = { now: false, changedAt: BEGAN };
    expect(await asks(other, null)).toBeNull();
    expect(keptBack).toHaveBeenLastCalledWith(ME, other);
  });
  // Catches: protected money that somebody takes out with a ticket from before a freeze, or after its person signed out, because nobody could say so just then.
  it('goes with a ticket only while somebody can say that it still holds, and a stop goes all the same', async () => {
    const away = [() => (pause = 'nobody can say'), () => (signIn = 'nobody can say')];
    for (const none of away) {
      [pause, signIn] = [
        { now: false, changedAt: null },
        { userId: ME, isOpen: true, since: BEGAN.toISOString() },
      ];
      none();
      expect(await asks(other)).toBe('unanswered');
      expect(await asks(stop)).toBeNull();
      tightens.mockRejectedValueOnce(new Error('no answer'));
      expect(await asks(stop)).toBe('unanswered');
      // With the passkey itself there is no ticket to ask about, only whether the account is paused.
      expect(await asks(other, null)).toBe(none === away[0] ? 'unanswered' : null);
      expect(await asks(stop, null)).toBeNull();
    }
  });
  // Catches: protected money that pays a stranger while its person stopped payments.
  it('is asked about payments as well, after its own rule and only when that lets it go', async () => {
    keptBack.mockResolvedValueOnce(null);
    pays.mockResolvedValueOnce('off');
    expect(await asks(other)).toBe('off');
    expect(pays).toHaveBeenLastCalledWith(ME, other);
    pays.mockClear();
    keptBack.mockResolvedValueOnce('frozen');
    expect(await asks(other)).toBe('frozen');
    expect(pays).not.toHaveBeenCalled();
  });
  it('never lets coins along, nor the same address on another network', async () => {
    pause = { now: true, changedAt: BEGAN };
    expect(await asks(goes({ to: KEEPER, data: '0x1234', value: '0x1' }))).toBe('frozen');
    expect(await asks(goes({ to: KEEPER, data: '0x1234', chainId: 1 }))).toBe('frozen');
    expect(keptBack).not.toHaveBeenCalled();
  });
});
