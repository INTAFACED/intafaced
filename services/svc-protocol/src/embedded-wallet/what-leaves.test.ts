import { toInstant, type LeavesDoor } from '@intafaced/money-contract';
import {
  SHARED_LEAVE,
  approveCardTypedData,
  fromSavingsTypedData,
  heldCardTypedData,
  leaveTypedData,
  moreCardsAddress,
  payOnceAddress,
  payTogetherAddress,
  sharesTypedData,
  type TypedData,
} from '@intafaced/personal-pay-vault';
import { permitTypedData, planTypedData, practiceKey, practicePoolPlace, practiceRunner, savingsPlace } from '@intafaced/savings-pool';
import { parseAmount } from '@intafaced/ledger-client/money';
import {
  ACCOUNTS_ABI,
  approve,
  balanceCheck,
  homeCall,
  invalidateCall,
  proofToSign,
  removeCall,
  removeManyCall,
  revokeCall,
  startCalls,
  throughAccount,
  transferCall,
} from '@intafaced/onchain-desk-contract/signed';
import { withdrawalAssetOf, type UserVenue, type VenueIntent } from '@intafaced/venue-contracts';
import { PRACTICE_VENUE_ID, PracticeStore, PracticeVenue } from '@intafaced/venue-practice';
import { TestVenueSimulator } from '@intafaced/venue-sim';
import { encodeFunctionData, erc20Abi, getAddress, parseAbi, type Address, type Hex } from 'viem';
import { privateKeyToAddress } from 'viem/accounts';
import { beforeEach, expect, it, vi } from 'vitest';
import { loadArtifact } from '../chain/artifacts.js';
import { whileFrozen } from '../keeper/while-frozen.js';
import type { Act, Transaction } from './while-paused.js';
import { leavesFromSetting, testSpending, whatLeaves } from './what-leaves.js';

const ME = '44444444-4444-4444-8444-444444444444';
const [DOLLARS, OTHER_COIN, SHOP, TRADING, MINE] = ['d011', '0c01', '77', 'de905170', '44'].map(
  (end) => `0x${end.padStart(40, '0')}` as const,
) as [Address, Address, Address, Address, Address];
const ask = vi.fn<LeavesDoor['ask']>();
const dollars = { chainId: 84_532, token: DOLLARS };
const ELSEWHERE = { chainId: 421_614, token: OTHER_COIN, to: `0x${'08'.repeat(20)}` } as const;
const [SAVINGS, RUNNER] = [`0x${'5a'.repeat(20)}`, `0x${'a5'.repeat(20)}`] as const;
const TOGETHER = `0x${'70'.repeat(20)}` as const;
const [POOL, ANOTHERS_POOL] = [`0x${'9a'.repeat(20)}`, `0x${'9b'.repeat(20)}`] as const;
const poolOf = (userId: string) => (userId === ME ? POOL : ANOTHERS_POOL);
const own = {
  trading: [{ ...dollars, to: TRADING }, ELSEWHERE],
  spending: testSpending,
  savings: { at: SAVINGS, runner: RUNNER, together: TOGETHER, poolOf },
};
const KEEPER = `0x${'6e'.repeat(20)}` as const;
/** The list that a freeze goes by, on a network where the limit is 100 a day and 50 for one address. */
const readContract = vi.fn();
const never = async () => Promise.reject(new Error('nobody asks this'));
const { protects } = whileFrozen({ freeze: { frozen: never }, stop: { stopped: never }, peopleOf: never });
const tightens = ({ data }: { data: string }) => protects({ client: { readContract } as never, keeper: KEEPER }, data as Hex);
const pays = (act: Act) => whatLeaves({ door: { ask }, dollars, own, keeperOn: () => KEEPER, tightens })(ME, act);
const typed = (
  primaryType: string,
  message: Readonly<Record<string, unknown>> = {},
  domain: Readonly<Record<string, unknown>> = { chainId: 84_532, verifyingContract: DOLLARS },
): Act => ({
  is: 'typed',
  from: MINE,
  primaryType,
  types: { [primaryType]: Object.keys(message).map((name) => ({ name, type: 'string' })) },
  message,
  domain,
});
/** A page that writes something beside what is signed. */
const beside = (act: Act, more: Readonly<Record<string, unknown>>): Act =>
  act.is === 'typed' ? { ...act, message: { ...act.message, ...more } } : act;
const goes = (more: Partial<Transaction>): Act => ({
  is: 'transaction',
  chainId: 84_532,
  from: MINE,
  to: DOLLARS,
  value: '0x0',
  data: '0x',
  nonce: 7,
  ...more,
});
const transfer = (to: string, units: bigint): Hex =>
  encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [to as Address, units] });
beforeEach(() => void ask.mockReset().mockResolvedValue({ no: null, left: null, again: null }));

// Catches: a payment to an address that no limit counts and no stop holds, because of how it is written.
it.each<[string, Act, string | null]>([
  ['dollars', goes({ data: transfer(SHOP, 60_500_000n) }), '60.5'],
  [
    'dollars by a contract’s own name in capitals',
    goes({ to: DOLLARS.toUpperCase().replace('0X', '0x'), data: transfer(SHOP, 1n) }),
    '0.000001',
  ],
  [
    'dollars fetched from themselves',
    goes({ data: encodeFunctionData({ abi: erc20Abi, functionName: 'transferFrom', args: [MINE, SHOP, 5_000_000n] }) }),
    '5',
  ],
  ['dollars with everything in capitals', goes({ data: `0x${transfer(SHOP, 2_000_000n).slice(2).toUpperCase()}` }), '2'],
  ['another coin', goes({ to: OTHER_COIN, data: transfer(SHOP, 5n) }), null],
  ['the same address on another network', goes({ chainId: 421_614, data: transfer(SHOP, 5n) }), null],
  ['the network’s own coin', goes({ to: SHOP, value: '0x1' }), null],
  ['the network’s own coin with something beside it', goes({ to: SHOP, value: '0x1', data: '0x1234' }), null],
])('asks before it signs %s', async (_, act, amount) => {
  expect(await pays(act)).toBeNull();
  const coin = amount === null ? null : dollars;
  expect(ask).toHaveBeenLastCalledWith({ userId: ME, send: { from: 'wallet', coin, wallet: MINE, nonce: 7, to: SHOP, amount } });
  ask.mockResolvedValueOnce({ no: 'off', left: null, again: null });
  expect(await pays(act)).toBe('off');
  ask.mockResolvedValueOnce({ no: 'over_day', left: '1', again: null });
  expect(await pays(act)).toBe('over day');
  ask.mockRejectedValueOnce(new Error('no answer'));
  expect(await pays(act)).toBe('limit unanswered');
});

it('asks before it signs something that lets others fetch a coin, and counts nothing for it: whoever takes that in counts it, or nobody does', async () => {
  const abi = parseAbi([
    'function approve(address, uint256)',
    'function increaseAllowance(address, uint256)',
    'function setApprovalForAll(address, bool)',
    'function approve(address, address, uint160, uint48)',
  ]);
  const right = (data: Hex, more: Partial<Transaction> = { to: OTHER_COIN }): Act => goes({ data, ...more });
  const theirs = { chainId: 84_532, verifyingContract: OTHER_COIN };
  for (const act of [
    typed('TransferWithAuthorization', {}, theirs),
    typed('ReceiveWithAuthorization', {}, { chainId: 1, verifyingContract: DOLLARS }),
    typed('Permit', {}, theirs),
    typed('PermitWitnessTransferFrom', {}, theirs),
    typed('Order', { sellToken: OTHER_COIN, receiver: SHOP.toUpperCase().replace('0X', '0x') }),
    // A swap: whoever wrote it says for how little it goes.
    typed('Order', { receiver: MINE }),
    typed('Order', { receiver: `0x${'0'.repeat(40)}` }),
    typed('Order'),
    // Their own savings: our contract puts dollars there and nowhere else, and svc-money hears of each time.
    typed('SavingsPlan', { runner: RUNNER, pool: POOL }),
    typed('Permit', { spender: SAVINGS }),
    right(encodeFunctionData({ abi, functionName: 'approve', args: [SAVINGS, 1n] }), {}),
    right(encodeFunctionData({ abi, functionName: 'approve', args: [SHOP, 1n] }), { chainId: 1 }),
    right(encodeFunctionData({ abi, functionName: 'approve', args: [SHOP, 1n] })),
    right(encodeFunctionData({ abi, functionName: 'increaseAllowance', args: [SHOP, 1n] })),
    right(encodeFunctionData({ abi, functionName: 'approve', args: [OTHER_COIN, SHOP, 1n, 1] })),
    right(encodeFunctionData({ abi, functionName: 'setApprovalForAll', args: [SHOP, true] })),
  ]) {
    ask.mockResolvedValueOnce({ no: 'off', left: null, again: null });
    expect(await pays(act)).toBe('off');
    expect(ask).toHaveBeenLastCalledWith({ userId: ME, send: null });
  }
  ask.mockClear();
  expect(await pays(right(encodeFunctionData({ abi, functionName: 'approve', args: [KEEPER, 1n] }), {}))).toBeNull();
  expect(ask).not.toHaveBeenCalled();
});

// Catches: a limit for a day that whoever holds the phone gets around by letting an address of theirs fetch the dollars, now or tomorrow.
it('lets nobody that we don’t know fetch dollars, however that is written and however little it is', async () => {
  const abi = parseAbi([
    'function approve(address, uint256)',
    'function increaseAllowance(address, uint256)',
    'function setApprovalForAll(address, bool)',
    'function approve(address, address, uint160, uint48)',
  ]);
  const permit2 = { chainId: 84_532, verifyingContract: `0x${'22'.repeat(20)}` };
  for (const act of [
    goes({ data: encodeFunctionData({ abi, functionName: 'approve', args: [SHOP, 1n] }) }),
    goes({ to: DOLLARS.toUpperCase().replace('0X', '0x'), data: encodeFunctionData({ abi, functionName: 'approve', args: [SHOP, 1n] }) }),
    goes({ data: encodeFunctionData({ abi, functionName: 'increaseAllowance', args: [SHOP, 1n] }) }),
    goes({ data: encodeFunctionData({ abi, functionName: 'setApprovalForAll', args: [SHOP, true] }) }),
    goes({ to: SHOP, data: encodeFunctionData({ abi, functionName: 'approve', args: [DOLLARS, SHOP, 1n, 1] }) }),
    typed('Permit', { spender: SHOP, value: '1' }),
    typed('Permit', { spender: SHOP, value: '1' }, { chainId: '0x14a34', verifyingContract: DOLLARS.toUpperCase().replace('0X', '0x') }),
    // Nobody can tell which coin that is.
    typed('Permit', { spender: SHOP, value: '1' }, {}),
    typed('PermitTransferFrom', { permitted: { token: DOLLARS, amount: '1' }, spender: SHOP }, permit2),
    typed('PermitBatch', { details: [{ token: OTHER_COIN }, { token: DOLLARS }], spender: SHOP }, permit2),
    typed('Order', { sellToken: DOLLARS, receiver: SHOP }),
    // Another runner could put them into a pool of his own.
    typed('SavingsPlan', { runner: SHOP, pool: SHOP }),
  ]) {
    ask.mockResolvedValue({ no: null, left: '1000', again: null });
    expect([act, await pays(act)]).toEqual([act, 'over day']);
    expect(ask).toHaveBeenLastCalledWith({ userId: ME, send: null });
    ask.mockResolvedValueOnce({ no: 'off', left: null, again: null });
    expect(await pays(act)).toBe('off');
    ask.mockRejectedValueOnce(new Error('no answer'));
    expect(await pays(act)).toBe('limit unanswered');
  }
});

const AN_HOUR = 1_798_765_200;
const handedIn = (more: object = {}, primaryType = 'TransferWithAuthorization', domain?: Readonly<Record<string, unknown>>) =>
  typed(
    primaryType,
    { from: MINE, to: SHOP, value: '5000000', validAfter: '0', validBefore: String(AN_HOUR), nonce: `0x${'AB'.repeat(32)}`, ...more },
    domain,
  );
// Catches: $50,000 that leave at once beside a limit of $1,000, because the wallet has them on the network that the exchange takes them in from.
it('counts every dollar coin that the settings name, by its own network, and lets nobody we don’t know fetch any of them', async () => {
  const theirs = { chainId: ELSEWHERE.chainId, token: ELSEWHERE.token };
  const domain = { chainId: theirs.chainId, verifyingContract: theirs.token };
  const there = (data: Hex): Act => goes({ chainId: theirs.chainId, to: theirs.token, data });
  ask.mockResolvedValue({ no: 'over_day', left: '1', again: null });
  expect(await pays(there(transfer(SHOP, 50_000_000_000n)))).toBe('over day');
  const send = { from: 'wallet', coin: theirs, wallet: MINE, nonce: 7, to: SHOP, amount: '50000' };
  expect(ask).toHaveBeenLastCalledWith({ userId: ME, send });
  expect(await pays(handedIn({}, undefined, domain))).toBe('over day');
  expect(ask).toHaveBeenLastCalledWith({ userId: ME, send: expect.objectContaining({ from: 'signature', coin: theirs, amount: '5' }) });
  ask.mockResolvedValue({ no: null, left: null, again: null });
  const permit2 = { chainId: theirs.chainId, verifyingContract: `0x${'22'.repeat(20)}` };
  for (const act of [
    there(encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [SHOP, 1n] })),
    typed('Permit', { spender: SHOP, value: '1' }, domain),
    typed('PermitTransferFrom', { permitted: { token: theirs.token, amount: '1' }, spender: SHOP }, permit2),
    typed('Order', { sellToken: theirs.token, receiver: SHOP }),
    // Their savings are on one network. Whatever stands at that address on another isn't theirs.
    typed('Permit', { spender: SAVINGS, value: '1' }, domain),
  ])
    expect([act, await pays(act)]).toEqual([act, 'over day']);
});

// Catches: a payment by signature that whoever signed it hands in alone, so that no part of the app and no limit ever hears of it.
it('counts a payment that others hand in before it is signed, by the number that the coin takes once', async () => {
  const send = { from: 'signature', coin: dollars, wallet: MINE, nonce: `0x${'ab'.repeat(32)}`, to: SHOP, amount: '5', validFrom: null };
  const diesAt = new Date(AN_HOUR * 1000).toISOString();
  for (const [act, says] of [
    [handedIn(), {}],
    [handedIn({}, 'ReceiveWithAuthorization'), {}],
    // The same in other letters, and whose coin it is where nobody says it.
    [handedIn({ to: SHOP.toUpperCase().replace('0X', '0x'), value: '0x4c4b40' }), {}],
    [handedIn({ value: 5_000_000, validBefore: AN_HOUR }), {}],
    [handedIn({}, undefined, {}), {}],
    [handedIn({ validAfter: String(AN_HOUR - 60) }), { validFrom: new Date((AN_HOUR - 60) * 1000).toISOString() }],
    [handedIn({ validBefore: String(2n ** 256n - 1n) }), { diesAt: '9999-12-31T23:59:59.000Z' }],
  ] as const) {
    ask.mockResolvedValueOnce({ no: null, left: null, again: null });
    expect(await pays(act)).toBeNull();
    expect(ask).toHaveBeenLastCalledWith({ userId: ME, send: { ...send, diesAt, ...says } });
    ask.mockResolvedValueOnce({ no: 'over_day', left: '1', again: null });
    expect(await pays(act)).toBe('over day');
  }
  ask.mockClear();
  // What can't be read isn't signed, and nobody is asked about it.
  for (const more of [{ value: undefined }, { value: 'all' }, { value: 1.5 }, { validBefore: undefined }, { validAfter: '' }])
    expect([more, await pays(handedIn(more))]).toEqual([more, 'limit unanswered']);
  expect(ask).not.toHaveBeenCalled();
  // What goes to their own Spending is still theirs: nothing of it is counted, and only a stop holds it.
  expect(await pays(handedIn({ to: testSpending(ME) }))).toBeNull();
  expect(ask.mock.calls).toEqual([[{ userId: ME, send: null }]]);
});

const exchange = (name: string, message: object) => typed(`HyperliquidTransaction:${name}`, { hyperliquidChain: 'Testnet', ...message });
const practice = (kind: string, payload: object) =>
  typed('Action', { venue: 'practice', kind, payload: JSON.stringify(payload), nonce: '1798726750251000' });
const THEN = 1_798_726_750;
const at = (second: number) => new Date(second * 1_000).toISOString();
// Catches: a stranger who is paid straight out of trading, while payments are stopped or the day's limit is used up.
it.each<[string, (to: string) => Act, string | null]>([
  ['a withdrawal', (destination) => exchange('Withdraw', { destination, amount: '9500.5', time: 1798726750251 }), '9500.5'],
  ['dollars to another account there', (destination) => exchange('UsdSend', { destination, amount: '5', time: '1798726750251' }), '5'],
  [
    'dollars by the fast way',
    (destinationRecipient) =>
      exchange('SendToEvmWithData', { token: 'USDC', amount: '5', destinationRecipient, destinationChainId: 6, nonce: 1798726750251 }),
    '5',
  ],
  [
    'dollars of its own kind',
    (destination) => exchange('SendAsset', { destination, token: 'USDC:0x01', amount: '5', nonce: 1798726750251 }),
    '5',
  ],
  [
    'another dollar coin of the exchange, of which it splits a cent finer than a dollar coin can',
    (destination) => exchange('SpotSend', { destination, token: 'USDT0:0x03', amount: '5.00000001', time: 1798726750251 }),
    '5.000001',
  ],
  [
    'a third one',
    (destination) => exchange('SpotSend', { destination, token: 'USDE:0x04', amount: '5.10000000', time: 1798726750251 }),
    '5.1',
  ],
  ['another dollar coin in practice', (destination) => practice('withdraw', { asset: 'USDH', amount: '60', destination }), '60'],
  ['another coin', (destination) => exchange('SpotSend', { destination, token: 'HYPE:0x02', amount: '5', time: 1798726750251 }), null],
  ['a withdrawal in practice', (destination) => practice('withdraw', { asset: 'USDC', amount: '60', destination }), '60'],
  ['dollars to another account in practice', (destination) => practice('usd_send', { asset: 'USDC', amount: '60', destination }), '60'],
])('asks before trading pays somebody: %s', async (_, to, amount) => {
  ask.mockResolvedValueOnce({ no: 'over_day', left: '1', again: null });
  expect(await pays(to(SHOP))).toBe('over day');
  // Each exchange has numbers of its own, and takes one for a time of its own.
  const act = to(SHOP);
  const isPractice = act.is === 'typed' && act.primaryType === 'Action';
  const time = { validFrom: isPractice ? null : at(THEN - 86_400), diesAt: at(THEN + 1 + 2 * 86_400) };
  const send = { from: 'trading', wallet: MINE, nonce: isPractice ? 1798726750251000 : 1798726750251, to: SHOP, amount, ...time };
  expect(ask).toHaveBeenLastCalledWith({ userId: ME, send });
  ask.mockRejectedValueOnce(new Error('no answer'));
  expect(await pays(to(SHOP))).toBe('limit unanswered');
  ask.mockClear();
  // Into their own wallet: still theirs.
  expect(await pays(to(MINE.toUpperCase().replace('0X', '0x')))).toBeNull();
  expect(ask).not.toHaveBeenCalled();
  // Into their own Spending no limit counts it. The card and the bank pay others out of that, so it waits while payments are stopped.
  if (amount === null) return;
  expect(await pays(to(testSpending(ME)))).toBeNull();
  expect(ask).toHaveBeenLastCalledWith({ userId: ME, send: null });
  ask.mockResolvedValueOnce({ no: 'off', left: null, again: null });
  expect(await pays(to(testSpending(ME)))).toBe('off');
});

/** Both exchanges for practice, as they really are: the one of the tests, and the one that the beta runs. */
interface RealOne {
  readonly exchange: Pick<UserVenue, 'venue' | 'prepare'>;
  /** What of a person's money can go to somebody there. */
  readonly kinds: readonly ('withdraw' | 'usd_send')[];
}
const REAL_ONES: Readonly<Record<string, () => RealOne>> = {
  'counts in millionths': () => {
    const sim = new TestVenueSimulator({ clock: () => new Date(), markets: [] });
    sim.deposit({ venueId: sim.venue.id, owner: MINE, subAccount: null }, 'USDC', parseAmount('10000'), 'seed');
    return { exchange: sim, kinds: ['withdraw', 'usd_send'] };
  },
  'counts in milliseconds': () => ({
    kinds: ['withdraw'],
    exchange: new PracticeVenue({
      id: PRACTICE_VENUE_ID,
      displayName: 'Practice',
      appEnv: 'test',
      chainId: 421_614,
      clock: () => new Date(),
      store: new PracticeStore(':memory:'),
      markets: [],
      history: {
        wideBook: () => Promise.reject(new Error('not here')),
        candles: async () => [],
        candlesSoFar: async ({ endMs }) => ({ rows: [], wholeToMs: endMs }),
        fundingHistory: async () => [],
      },
      start: parseAmount('10000'),
      deposit: { ...dollars, network: 'the TEST chain', asset: 'USDC', address: TRADING, tokenDecimals: 6 },
    }),
  }),
};
// Catches: a limit that reads the numbers of a practice exchange as another time than it does, because a test made them up instead of asking the exchange.
it.each(Object.entries(REAL_ONES))(
  'says of what the real practice exchange that %s prepares until when it would take it',
  async (_, open) => {
    const { exchange, kinds } = open();
    const account = { venueId: exchange.venue.id, owner: MINE, subAccount: null };
    const paid = { amount: parseAmount('1000'), destination: SHOP };
    const intents = {
      withdraw: { kind: 'withdraw', asset: withdrawalAssetOf({}, 'USDC'), ...paid, withdrawalKey: 'withdraw:me:1' },
      usd_send: { kind: 'usd_send', asset: 'USDC', ...paid, sendKey: 'send:me:2' },
    } as const;
    for (const kind of kinds) {
      const before = Date.now();
      const { typedData, expiresAtMs, nonce } = await exchange.prepare(account, { address: MINE, role: 'owner' }, intents[kind]);
      if (expiresAtMs === undefined || nonce === undefined)
        throw new Error('the practice exchange has to say its number and until when it takes it');
      ask.mockClear();
      expect(await pays({ is: 'typed', from: MINE, ...(typedData as object) } as Act)).toBeNull();
      const send = ask.mock.calls[0]?.[0].send;
      expect(send).toMatchObject({ from: 'trading', nonce: Number(nonce), to: SHOP, amount: '1000', validFrom: null });
      const last = Date.parse(send?.from === 'trading' ? send.diesAt : '');
      expect(last).toBeGreaterThanOrEqual(expiresAtMs);
      expect(last).toBeLessThan(expiresAtMs + 1_000);
      expect(expiresAtMs).toBeGreaterThan(before + 86_400_000);
    }
  },
);

// Catches: a stranger who is paid while the gate reads the owner's own address, or another coin, out of a field that nobody signs.
it('reads only what is signed, whatever stands beside it', async () => {
  const wire = { token: 'USDC', amount: '5', destinationRecipient: SHOP, nonce: 1 };
  for (const act of [
    beside(exchange('SendToEvmWithData', wire), { destination: MINE }),
    beside(exchange('Withdraw', { destination: SHOP, amount: '5', time: 1 }), { token: 'X', destinationRecipient: MINE, nonce: 2 }),
    beside(exchange('UsdSend', { destination: SHOP, amount: '5', time: 1 }), { token: 'X' }),
  ]) {
    ask.mockResolvedValueOnce({ no: 'off', left: null, again: null });
    expect(await pays(act)).toBe('off');
    expect(ask).toHaveBeenLastCalledWith({
      userId: ME,
      send: expect.objectContaining({ from: 'trading', wallet: MINE, nonce: 1, to: SHOP, amount: '5' }),
    });
  }
  ask.mockResolvedValueOnce({ no: 'off', left: null, again: null });
  expect(await pays(beside(typed('Order', { receiver: SHOP }), { taker: MINE }))).toBe('off');
  // Without the names of its fields nobody can tell whom it pays, so nobody says yes.
  ask.mockClear().mockRejectedValue(new Error('no answer'));
  for (const types of [{}, { 'HyperliquidTransaction:Withdraw': 'destination' }]) {
    const nameless = exchange('Withdraw', { destination: MINE, amount: '5', time: 1 });
    expect(await pays(nameless.is === 'typed' ? { ...nameless, types } : nameless)).toBe('limit unanswered');
  }
});

/** Every kind that an exchange knows, so that a new one has to be put here before anybody can use it. */
const KINDS: Readonly<Record<VenueIntent['kind'], 'within' | 'waits' | 'counts'>> = {
  place_order: 'within',
  place_orders: 'within',
  amend_order: 'within',
  replace_order: 'within',
  move_trigger: 'within',
  cancel_order: 'within',
  cancel_orders: 'within',
  schedule_cancel: 'within',
  update_leverage: 'within',
  update_isolated_margin: 'within',
  market_margin_transfer: 'within',
  spot_perps_transfer: 'within',
  set_account_mode: 'within',
  set_position_mode: 'within',
  create_sub_account: 'within',
  sub_account_transfer: 'within',
  move_position: 'within',
  approve_agent: 'within',
  revoke_agent: 'within',
  approve_builder_fee: 'within',
  staking_transfer: 'within',
  staking_delegate: 'within',
  borrow: 'within',
  repay: 'within',
  // No trade waits for it, so it asks like anything new.
  claim_rewards: 'waits',
  set_referrer: 'waits',
  // Somebody else trades with it.
  vault_transfer: 'waits',
  withdraw: 'counts',
  usd_send: 'counts',
};
// Catches: somebody who can't get out of a trade because nobody answers about payments, and a kind that nobody thought about.
it('asks nobody about what the exchange moves within trading', async () => {
  for (const act of [
    exchange('UsdClassTransfer', { amount: '5', toPerp: true, nonce: 1 }),
    exchange('ApproveAgent', { agentAddress: SHOP, nonce: 1 }),
    exchange('SendAsset', { destination: `0x20${'0'.repeat(38)}`, token: 'USDC:0x01', amount: '5', nonce: 1 }),
    typed('Agent', { source: 'b' }, { name: 'Exchange', chainId: 1337 }),
    practice('vault_transfer', { direction: 'withdraw', vault: SHOP, amount: '5' }),
  ])
    expect(await pays(act)).toBeNull();
  expect(ask).not.toHaveBeenCalled();
  for (const [kind, is] of Object.entries(KINDS)) {
    ask.mockClear();
    expect(await pays(practice(kind, { direction: 'deposit', destination: SHOP, amount: '5' }))).toBeNull();
    expect([kind, ask.mock.calls.map(([{ send }]) => (send === null ? 'waits' : 'counts'))]).toEqual([kind, is === 'within' ? [] : [is]]);
  }
});

// Catches: "Stop now" that holds only the ways somebody thought of.
it('signs nothing that it doesn’t know while payments are stopped', async () => {
  const swap = encodeFunctionData({ abi: parseAbi(['function swap(uint256)']), args: [1n] });
  const INTAFACED = { name: 'INTAFACED Get paid', chainId: 84_532, verifyingContract: DOLLARS };
  const proof = proofToSign({ person: ME, wallet: MINE, at: 1 });
  const theirs = [
    { is: 'key' },
    goes({ to: SHOP, data: swap }),
    goes({ to: SHOP, data: '0x1234' }),
    typed('Approve', { spender: SHOP }),
    typed('SecondApproval', { firm: SHOP }, INTAFACED),
    typed('Agent', { source: 'b' }, { name: 'Somebody', chainId: 1337 }),
    typed('WalletProof', { wallet: MINE }, { name: 'Somebody' }),
    typed('WalletProof', { wallet: MINE }, { name: 'INTAFACEDx' }),
    typed('Recover', { owner: SHOP }, { chainId: 84_532, verifyingContract: SHOP }),
    practice('something new', {}),
    practice('', {}),
    typed('constructor'),
  ] satisfies Act[];
  for (const act of theirs) {
    ask.mockClear().mockResolvedValueOnce({ no: 'off', left: null, again: null });
    expect([act, await pays(act)]).toEqual([act, 'off']);
    expect(ask).toHaveBeenLastCalledWith({ userId: ME, send: null });
    ask.mockRejectedValueOnce(new Error('no answer'));
    expect(await pays(act)).toBe('limit unanswered');
    // It isn't a payment that anybody could count.
    expect(await pays(act)).toBeNull();
  }
  // This hands the whole trading account to somebody, so no limit could count it.
  for (const name of ['ConvertToMultiSigUser', 'SomethingNew']) {
    expect(await pays(exchange(name, { signers: SHOP, nonce: 1 }))).toBe('over day');
    ask.mockResolvedValueOnce({ no: 'off', left: null, again: null });
    expect(await pays(exchange(name, { signers: SHOP, nonce: 1 }))).toBe('off');
  }
  ask.mockClear();
  for (const act of [
    goes({ to: SHOP }),
    typed('WalletProof', proof.message, proof.domain),
    typed('OpenPurchase', { wallet: MINE }, INTAFACED),
    typed('ShowTrading', { wallet: MINE }, INTAFACED),
    typed('Recover', { owner: SHOP }, { chainId: 84_532, verifyingContract: KEEPER.toUpperCase().replace('0X', '0x') }),
    typed('StandWithOwner', { safe: SHOP }, { chainId: 84_532, verifyingContract: KEEPER }),
  ])
    expect([act, await pays(act)]).toEqual([act, null]);
  expect(ask).not.toHaveBeenCalled();
});

// Catches: an order from the wallet that nobody can end any more, or coins that nobody brings home, because payments are stopped or nobody answers.
it('ends orders and brings home what is left of them at any time, and starts none while payments are stopped', async () => {
  ask.mockRejectedValue(new Error('no answer'));
  const [id, uid] = [`0x${'1d'.repeat(32)}`, `0x${'1e'.repeat(56)}`] as const;
  const params = { handler: SHOP, salt: id, staticInput: '0x' } as const;
  const at = { epoch: 3n, wallet: MINE, account: TRADING };
  const home = [
    homeCall(at),
    balanceCheck(SHOP, { token: DOLLARS, account: TRADING, units: 5n }),
    transferCall(DOLLARS, { to: MINE, units: 5n }),
  ];
  const ends = [removeCall(id), removeManyCall, revokeCall(params, at), approve(DOLLARS, SHOP, 0n), ...home];
  const through = (calls: Parameters<typeof throughAccount>[0], more: Partial<Transaction> = {}) =>
    goes({ to: SHOP, data: throughAccount(calls), ...more });
  for (const act of [through(ends), ...ends.map((one) => through([one])), goes({ to: SHOP, data: invalidateCall(uid).callData })])
    expect([act, await pays(act)]).toEqual([act, null]);
  expect(ask).not.toHaveBeenCalled();
  const starts = startCalls({ ...at, params, sellToken: DOLLARS, allow: 5n });
  const others = [...starts, transferCall(DOLLARS, { to: SHOP, units: 5n }), { target: SHOP, callData: throughAccount([]) }];
  for (const one of others) {
    expect([one, await pays(through([removeCall(id), one]))]).toEqual([one, 'limit unanswered']);
    expect(ask).toHaveBeenLastCalledWith({ userId: ME, send: null });
  }
  // Told to act as another contract, or with coins beside it, nobody knows what it does.
  const hook = { target: SHOP, value: 0n, callData: removeCall(id).callData, allowFailure: false, isDelegateCall: false };
  const told = (more: Partial<typeof hook>) =>
    goes({ to: SHOP, data: encodeFunctionData({ abi: ACCOUNTS_ABI, functionName: 'executeOwnHooks', args: [[{ ...hook, ...more }]] }) });
  expect([await pays(told({})), await pays(told({ isDelegateCall: true })), await pays(told({ value: 1n }))]).toEqual([
    null,
    'limit unanswered',
    'limit unanswered',
  ]);
});

// Catches: somebody who can't put money behind a trade that is about to be closed, because of a limit on what they pay or because it doesn't answer.
it('asks nobody about money that stays their own, nor about what pays nobody', async () => {
  ask.mockRejectedValue(new Error('no answer'));
  const permit2 = parseAbi(['function approve(address, address, uint160, uint48)']);
  for (const act of [
    goes({ data: transfer(TRADING, 5_000_000_000n) }),
    goes({ data: `${transfer(TRADING, 5_000_000_000n)}00000001` }),
    goes({ chainId: 421_614, to: OTHER_COIN, data: transfer(ELSEWHERE.to, 5_000_000_000n) }),
    goes({ data: transfer(SHOP, 0n) }),
    // They take back what somebody was allowed to fetch.
    goes({ data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [SHOP, 0n] }) }),
    goes({ to: SHOP, data: encodeFunctionData({ abi: permit2, functionName: 'approve', args: [DOLLARS, SHOP, 0n, 0] }) }),
    ...[0, 31, 33, 64, 600].map((bytes) => ({ is: 'message', bytes }) as const),
  ] as const)
    expect(await pays(act)).toBeNull();
  // Their own Spending is no payment, and waits while payments are stopped.
  expect(await pays(goes({ data: transfer(testSpending(ME), 5n) }))).toBe('limit unanswered');
  expect(ask).toHaveBeenLastCalledWith({ userId: ME, send: null });
  // Somebody else's Spending is somebody else.
  expect(await pays(goes({ data: transfer(testSpending(ME.replace(/4/g, '5')), 5n) }))).toBe('limit unanswered');
  // Trading takes in this coin on this network, and what else goes to that address is gone.
  for (const lost of [
    goes({ to: OTHER_COIN, data: transfer(TRADING, 5n) }),
    goes({ chainId: 421_614, to: OTHER_COIN, data: transfer(TRADING, 5n) }),
    goes({ data: transfer(ELSEWHERE.to, 5n) }),
    goes({ chainId: 421_614, to: OTHER_COIN, data: transfer(testSpending(ME), 5n) }),
  ])
    expect(await pays(lost)).toBe('limit unanswered');
});

// Catches: savings that somebody else can take out, because what is handed over is their part of the pool and not dollars.
it('holds their part of the savings pool like the dollars in it', async () => {
  const abi = parseAbi([
    'function approve(address, uint256)',
    'function increaseAllowance(address, uint256)',
    'function approve(address, address, uint160, uint48)',
    'function transferFrom(address, address, uint256)',
    'function deposit(uint256, address)',
    'function mint(uint256, address)',
  ]);
  const pool = (data: Hex): Act => goes({ to: POOL.toUpperCase().replace('0X', '0x'), data });
  const its = { chainId: 84_532, verifyingContract: POOL };
  const gives = (to: Address): readonly Act[] => [
    pool(transfer(to, 5n)),
    pool(encodeFunctionData({ abi, functionName: 'transferFrom', args: [MINE, to, 5n] })),
  ];
  const others = [
    ...gives(SHOP),
    pool(encodeFunctionData({ abi, functionName: 'approve', args: [SHOP, 1n] })),
    pool(encodeFunctionData({ abi, functionName: 'increaseAllowance', args: [SHOP, 1n] })),
    goes({ to: OTHER_COIN, data: encodeFunctionData({ abi, functionName: 'approve', args: [POOL, SHOP, 1n, 1] }) }),
    typed('Permit', { spender: SHOP, value: '1' }, its),
    typed(
      'PermitTransferFrom',
      { permitted: { token: POOL, amount: '5' }, spender: SHOP },
      { chainId: 84_532, verifyingContract: OTHER_COIN },
    ),
    ...[SHOP, TOGETHER, SAVINGS].map((receiver) => typed('Order', { sellToken: POOL, receiver })),
    typed('SavingsPlan', { runner: RUNNER, pool: SHOP }),
    typed('SavingsPlan', { runner: RUNNER, pool: ANOTHERS_POOL }),
    // What pays out of savings and wallet together takes no dollars by a right, nothing out of another pool, and is one contract alone.
    typed('Permit', { spender: TOGETHER, value: '1' }),
    typed('FromSavings', { pool: ANOTHERS_POOL }, { chainId: 84_532, verifyingContract: TOGETHER }),
    typed('FromSavings', { pool: POOL }, { chainId: 84_532, verifyingContract: SHOP }),
    typed('FromSavings', { pool: POOL }, { chainId: 421_614, verifyingContract: TOGETHER }),
    // Dollars that go in for somebody else, whichever pool it is.
    ...[POOL, OTHER_COIN].flatMap((to) => [
      goes({ to, data: encodeFunctionData({ abi, functionName: 'deposit', args: [5n, SHOP] }) }),
      goes({ to, data: encodeFunctionData({ abi, functionName: 'mint', args: [5n, SHOP] }) }),
    ]),
  ];
  for (const act of others) {
    expect([act, await pays(act)]).toEqual([act, 'over day']);
    ask.mockResolvedValueOnce({ no: 'off', left: null, again: null });
    expect(await pays(act)).toBe('off');
    // No limit can count it: it isn't worth one dollar each.
    expect(ask).toHaveBeenLastCalledWith({ userId: ME, send: null });
  }
  // Their own savings go on, and only a stop holds what puts more in.
  for (const act of [
    pool(encodeFunctionData({ abi, functionName: 'approve', args: [SAVINGS, 1n] })),
    typed('Permit', { spender: SAVINGS, value: '1' }, its),
    typed('Permit', { spender: TOGETHER, value: '1' }, its),
    typed('FromSavings', { pool: POOL }, { chainId: 84_532, verifyingContract: TOGETHER }),
    pool(encodeFunctionData({ abi, functionName: 'deposit', args: [5n, MINE] })),
    pool(encodeFunctionData({ abi, functionName: 'mint', args: [5n, MINE] })),
    typed('Order', { sellToken: POOL, receiver: MINE }),
  ]) {
    expect([act, await pays(act)]).toEqual([act, null]);
    ask.mockResolvedValueOnce({ no: 'off', left: null, again: null });
    expect(await pays(act)).toBe('off');
  }
  ask.mockClear();
  for (const act of [
    ...gives(MINE),
    pool(transfer(SHOP, 0n)),
    pool(encodeFunctionData({ abi, functionName: 'approve', args: [SHOP, 0n] })),
  ])
    expect([act, await pays(act)]).toEqual([act, null]);
  expect(ask).not.toHaveBeenCalled();
});

// Catches: somebody's own savings held back by the limit on what they pay, and a stranger's account taken for theirs.
it('counts no coins that go from the wallet into their own protected account, and everything else that goes there', async () => {
  const own_ = `0x${'5a'.repeat(20)}`;
  const isOwn = vi.fn(
    async (userId: string, at: { chainId: number; to: string }) => userId === ME && at.chainId === 84_532 && at.to === own_,
  );
  const to = whatLeaves({ door: { ask }, dollars, own, ownAccount: isOwn });
  for (const act of [goes({ data: transfer(own_, 2_000_000_000n) }), goes({ to: OTHER_COIN, data: transfer(own_, 5n) })]) {
    expect(await to(ME, act)).toBeNull();
    expect(ask).toHaveBeenLastCalledWith({ userId: ME, send: null });
    // While payments are stopped it waits like them.
    ask.mockResolvedValueOnce({ no: 'off', left: null, again: null });
    expect(await to(ME, act)).toBe('off');
    ask.mockRejectedValueOnce(new Error('no answer'));
    expect(await to(ME, act)).toBe('limit unanswered');
  }
  const OTHERS = ME.replace(/4/g, '5');
  for (const [who, act] of [
    [ME, goes({ data: transfer(SHOP, 5n) })],
    [ME, goes({ chainId: 421_614, data: transfer(own_, 5n) })],
    // Beside the network's own coin anything can be written, and out of trading nobody knows on which network it arrives.
    [ME, goes({ to: own_, value: '0x1' })],
    [ME, exchange('Withdraw', { destination: own_, amount: '5', time: 1 })],
    [OTHERS, goes({ data: transfer(own_, 5n) })],
  ] as const) {
    await to(who, act);
    expect(ask).toHaveBeenLastCalledWith({ userId: who, send: expect.objectContaining({ from: expect.any(String) }) });
  }
});

// Catches: a deposit into their own protected account that uses up the day because it goes by one signature, and a way round the limit by calling one that.
it('says of a payment by signature into their own protected account that it stays theirs, and counts every other one', async () => {
  const own_ = `0x${'5a'.repeat(20)}`;
  const isOwn = vi.fn(
    async (userId: string, at: { chainId: number; to: string }) => userId === ME && at.chainId === 84_532 && at.to === own_,
  );
  const to = whatLeaves({ door: { ask }, dollars, own, ownAccount: isOwn });
  const inSeconds = (seconds: number) => String(Math.floor(Date.now() / 1000) + seconds);
  const soon = { validBefore: inSeconds(600) };
  const [mine, another] = [handedIn({ to: own_, ...soon }), handedIn({ to: SHOP, ...soon })];
  const isCounted = (who = ME) =>
    expect(ask).toHaveBeenLastCalledWith({
      userId: who,
      send: expect.not.objectContaining({ staysTheirs: expect.anything() }),
    });
  expect(await to(ME, mine)).toBeNull();
  expect(ask).toHaveBeenLastCalledWith({
    userId: ME,
    send: expect.objectContaining({ from: 'signature', coin: dollars, to: own_, amount: '5', staysTheirs: true }),
  });
  // While payments are stopped it waits like them, and without an answer nothing is signed.
  ask.mockResolvedValueOnce({ no: 'off', left: null, again: null });
  expect(await to(ME, mine)).toBe('off');
  ask.mockRejectedValueOnce(new Error('no answer'));
  expect(await to(ME, mine)).toBe('limit unanswered');
  const OTHERS = ME.replace(/4/g, '5');
  for (const [who, act] of [
    [ME, another],
    [OTHERS, mine],
    // It can be handed in on a later day, or for longer than anybody can say whose the account is.
    [ME, handedIn({ to: own_, validBefore: inSeconds(86_400) })],
    [ME, handedIn({ to: own_, ...soon, validAfter: inSeconds(60) })],
    // Nobody can say which coin it is, or on which network.
    [ME, handedIn({ to: own_, ...soon }, undefined, {})],
    [ME, handedIn({ to: own_, ...soon }, undefined, { chainId: ELSEWHERE.chainId, verifyingContract: ELSEWHERE.token })],
  ] as const) {
    ask.mockClear();
    await to(who, act);
    expect(ask).toHaveBeenCalledTimes(1);
    isCounted(who);
    expect(ask).toHaveBeenLastCalledWith({ userId: who, send: expect.objectContaining({ from: 'signature', amount: '5' }) });
  }
  // Not theirs, not for a day yet, or nobody can say whose it is now.
  isOwn.mockResolvedValueOnce(false);
  await to(ME, mine);
  isCounted();
});

// Catches: a way round "stop payments" through protected money, and a stop there that waits for an answer.
it('holds what protected money pays somebody else while payments are stopped, and never what protects it', async () => {
  const { abi } = loadArtifact('AccountKeeper');
  const [account, ZERO] = [`0x${'5a'.repeat(20)}`, `0x${'0'.repeat(40)}`];
  const keeper = (functionName: string, args: readonly unknown[]) =>
    goes({ to: KEEPER, data: encodeFunctionData({ abi, functionName, args }) });
  const out = (to: string): readonly Act[] => [keeper('pay', [account, DOLLARS, to, 5n]), keeper('paySlowly', [account, DOLLARS, to, 5n])];
  for (const act of out(SHOP)) {
    ask.mockResolvedValueOnce({ no: 'off', left: null, again: null });
    expect(await pays(act)).toBe('off');
    // Its own limit counts it.
    expect(ask).toHaveBeenLastCalledWith({ userId: ME, send: null });
    expect(await pays(act)).toBeNull();
    ask.mockRejectedValueOnce(new Error('no answer'));
    expect(await pays(act)).toBe('limit unanswered');
  }
  ask.mockClear().mockRejectedValue(new Error('no answer'));
  for (const act of [
    ...out(MINE),
    keeper('pay', [account, DOLLARS, TRADING, 5n]),
    keeper('stop', [account, 0n, [], []]),
    keeper('alive', [account]),
    keeper('stopAll', [account]),
    keeper('setDaily', [account, ZERO]),
  ])
    expect(await pays(act)).toBeNull();
  expect(ask).not.toHaveBeenCalled();
});

// Catches: payments that are stopped, and somebody else who has the whole account two weeks later.
it('holds whatever loosens protected money while payments are stopped, and never what tightens it', async () => {
  const { abi } = loadArtifact('AccountKeeper');
  const account = `0x${'5a'.repeat(20)}`;
  const keeper = (functionName: string, args: readonly unknown[]) =>
    goes({ to: KEEPER, data: encodeFunctionData({ abi, functionName, args }) });
  const limit = (perDay: bigint, perPayee: bigint) => keeper('setLimit', [account, DOLLARS, { perDay, perPayee }]);
  const cap = (perDay: bigint) => keeper('setCap', [account, DOLLARS, SHOP, perDay]);
  const allowance = (perDay: bigint) => ({ token: DOLLARS, perDay, total: 9n, until: 1_900_000_000, payees: [] });
  const reads = async ({ functionName }: { functionName: string }) => (functionName === 'limitOf' ? [100n, 50n] : [30n, true]);
  readContract.mockReset().mockImplementation(reads);
  const theirs = { perDay: 9n, perPayee: 9n };
  const names = { daily: SHOP, heir: SHOP, silence: 60, guardians: [SHOP], threshold: 1, overrule: 1, tokens: [DOLLARS], limits: [theirs] };
  const looser = [
    // An account of somebody else that this wallet takes over, with whoever stands in it as friends and heir at once.
    keeper('take', [account, names]),
    keeper('make', [names, 1n]),
    keeper('inherit', [account]),
    keeper('recover', [account, SHOP, false, 0n, [], []]),
    keeper('setOwner', [account, SHOP]),
    keeper('setOwner', [account, MINE]),
    keeper('leave', [account, SHOP]),
    keeper('leave', [account, MINE]),
    keeper('setDaily', [account, SHOP]),
    keeper('setDailyWith', [account, SHOP, allowance(1n)]),
    keeper('makeWith', [names, 1n, allowance(1n)]),
    keeper('allow', [account, SHOP, allowance(1n)]),
    keeper('setGuardians', [account, [SHOP], 1, 1]),
    keeper('setHeir', [account, SHOP, 60]),
    keeper('accept', [account]),
    limit(101n, 50n),
    limit(100n, 51n),
    cap(31n),
    goes({ to: KEEPER, data: '0x12345678' }),
  ];
  for (const act of looser) {
    ask.mockResolvedValueOnce({ no: 'off', left: null, again: null });
    expect([act, await pays(act)]).toEqual([act, 'off']);
    expect(ask).toHaveBeenLastCalledWith({ userId: ME, send: null });
    ask.mockRejectedValueOnce(new Error('no answer'));
    expect(await pays(act)).toBe('limit unanswered');
    // The rules of the account itself hold it otherwise.
    expect(await pays(act)).toBeNull();
  }
  ask.mockClear().mockRejectedValue(new Error('no answer'));
  for (const act of [limit(100n, 50n), limit(0n, 0n), cap(30n), cap(0n)]) expect([act, await pays(act)]).toEqual([act, null]);
  expect(ask).not.toHaveBeenCalled();
  // Nobody can compare it, so it counts as one that rises.
  readContract.mockRejectedValue(new Error('no answer'));
  expect(await pays(limit(0n, 0n))).toBe('limit unanswered');
  const nobodySays = whatLeaves({ door: { ask }, dollars, own, keeperOn: () => KEEPER, tightens: never });
  expect(await nobodySays(ME, limit(0n, 0n))).toBe('limit unanswered');
  // With the network away a stop goes all the same.
  expect(await pays(keeper('stop', [account, 0n, [], []]))).toBeNull();
});

const SAFE = `0x${'5a'.repeat(20)}` as const;
const toSafe = parseAbi([
  'function execTransaction(address, uint256, bytes, uint8, uint256, uint256, uint256, address, address, bytes)',
  'function approveHash(bytes32)',
]);
const inPool = parseAbi(['function withdraw(uint256, address, address)', 'function redeem(uint256, address, address)']);
const told = { to: DOLLARS as Address, value: 0n, data: transfer(MINE, 5n), operation: 0, gasPrice: 0n };
/** The same thing said to a Safe in both ways: by its owner, and in a signature that anybody can hand in. */
const safeDoes = (more: Partial<typeof told> = {}, beside: Partial<Transaction> = {}): readonly [Act, Act] => {
  const { to, value, data, operation, gasPrice } = { ...told, ...more };
  const args = [to, value, data, operation, 0n, 0n, gasPrice, DOLLARS, SHOP, '0x01'] as const;
  return [
    goes({ to: SAFE, data: encodeFunctionData({ abi: toSafe, functionName: 'execTransaction', args }), ...beside }),
    typed(
      'SafeTx',
      { to, value: String(value), data, operation, safeTxGas: '0', baseGas: '0', gasPrice: String(gasPrice), nonce: '0' },
      { chainId: 84_532, verifyingContract: SAFE },
    ),
  ];
};
const poolPays = (functionName: 'withdraw' | 'redeem', to: Address, more: Partial<Transaction> = {}): Act =>
  goes({ to: SAVINGS, data: encodeFunctionData({ abi: inPool, functionName, args: [5n, to, MINE] }), ...more });

// Catches: somebody paid out of an account or a savings pool of this person, which no limit counts and no stop holds, because another contract sends it.
it('lets no other contract pay somebody at this wallet’s word, in whatever way it is told', async () => {
  const [byOwner, bySignature] = safeDoes({ data: transfer(SHOP, 5n) });
  // As the network knows them.
  expect(byOwner).toMatchObject({ data: expect.stringMatching(/^0x6a761202/) });
  const approved = encodeFunctionData({ abi: toSafe, functionName: 'approveHash', args: [`0x${'1'.repeat(64)}`] });
  expect(approved).toMatch(/^0xd4d9bdcd/);
  for (const act of [
    byOwner,
    bySignature,
    ...safeDoes({ to: OTHER_COIN, data: transfer(SHOP, 5n) }),
    ...safeDoes({ to: SHOP, value: 1n, data: '0x' }),
    ...safeDoes({ to: SHOP, value: 0n, data: '0x' }),
    // Into their own wallet, and yet somebody is paid, or it is another contract that acts for them.
    ...safeDoes({ gasPrice: 1n }),
    ...safeDoes({ operation: 1 }),
    ...safeDoes({ to: MINE, value: 1n, data: '0x1234' }),
    ...safeDoes({ value: 1n }),
    ...safeDoes({ data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [MINE, 5n] }) }),
    ...safeDoes({ data: '0x12345678' }),
    // A few of the network’s own coins beside it.
    safeDoes({ data: transfer(SHOP, 5n) }, { value: '0x1' })[0],
    goes({ to: SAFE, data: approved }),
    typed('SafeMessage', { message: '0x1234' }, { chainId: 84_532, verifyingContract: SAFE }),
    { is: 'message', bytes: 32 } as const,
    poolPays('withdraw', SHOP),
    poolPays('redeem', SHOP),
    poolPays('redeem', SHOP, { value: '0x1' }),
  ]) {
    expect([act, await pays(act)]).toEqual([act, 'over day']);
    expect(ask).toHaveBeenLastCalledWith({ userId: ME, send: null });
    ask.mockResolvedValueOnce({ no: 'off', left: null, again: null });
    expect(await pays(act)).toBe('off');
    ask.mockRejectedValueOnce(new Error('no answer'));
    expect(await pays(act)).toBe('limit unanswered');
  }
  // What can't be read isn't signed.
  for (const missing of ['value', 'operation', 'gasPrice']) {
    const [, act] = safeDoes();
    if (act.is !== 'typed') throw new Error('no signature');
    const { [missing]: _, ...message } = act.message;
    expect([missing, await pays({ ...act, message })]).toEqual([missing, 'limit unanswered']);
  }
});

// Catches: money that nobody gets out any more, because what holds a payment also holds the way into the person's own wallet.
it('asks nobody about what another contract pays into this wallet', async () => {
  ask.mockRejectedValue(new Error('no answer'));
  for (const act of [...safeDoes(), ...safeDoes({ to: MINE, value: 1n, data: '0x' }), poolPays('withdraw', MINE), poolPays('redeem', MINE)])
    expect([act, await pays(act)]).toEqual([act, null]);
  expect(ask).not.toHaveBeenCalled();
  // A few coins that go along with it are a payment.
  expect(await pays(poolPays('withdraw', MINE, { value: '0x1' }))).toBe('limit unanswered');
  // Another contract that is told to pay this wallet: another coin, or something that only listens to that name. It waits while payments are stopped.
  for (const act of [...safeDoes({ to: OTHER_COIN }), ...safeDoes({ to: SHOP })]) {
    expect(await pays(act)).toBe('limit unanswered');
    expect(ask).toHaveBeenLastCalledWith({ userId: ME, send: null });
    ask.mockResolvedValueOnce({ no: 'off', left: null, again: null });
    expect(await pays(act)).toBe('off');
    ask.mockResolvedValueOnce({ no: null, left: null, again: null });
    expect(await pays(act)).toBeNull();
  }
});

// Catches: whoever holds the phone shares a card with themselves, or says yes to their own payment, and takes more than may leave in a day.
it('counts a card that somebody shares and a yes to a payment with it, and lets its contract fetch what those allow', async () => {
  const set = leavesFromSetting({
    url: 'http://127.0.0.1:4062',
    secret: 's'.repeat(32),
    s2s: undefined,
    dollars: JSON.stringify({ chainId: 84_532, token: DOLLARS, trading: [], spending: null, savings: null }),
  });
  const pay = payOnceAddress(DOLLARS);
  const at = { chainId: 84_532, guard: moreCardsAddress(pay) };
  const words = whatLeaves({ ...set, door: { ask } });
  const signs = ({ primaryType, message, domain }: TypedData) => words(ME, typed(primaryType, message, { ...domain }));
  const [slot, number] = [`0x${'1a'.repeat(32)}`, `0x${'2b'.repeat(32)}`] as const;
  const card = { owner: getAddress(MINE), slot, holder: getAddress(SHOP), limit: 20_000_000n, version: 0n, deadline: 1_800_000_000n };
  const diesAt = toInstant(1_800_000_000n);
  const counted = (send: object) => ({
    userId: ME,
    send: { from: 'signature', coin: dollars, wallet: MINE, validFrom: null, diesAt, ...send },
  });
  ask.mockResolvedValue({ no: null, left: '1000', again: null });
  expect(await signs(heldCardTypedData(at, card))).toBeNull();
  expect(ask.mock.lastCall?.[0]).toMatchObject(counted({ nonce: slot, to: at.guard.toLowerCase(), amount: '20' }));
  expect(ask.mock.lastCall?.[0].send).not.toHaveProperty('yes');
  const yes = { cardId: slot, paymentId: number, to: getAddress(SHOP), amount: 500_000_000n, deadline: 1_800_000_000n };
  expect(await signs(approveCardTypedData(at, yes))).toBeNull();
  expect(ask.mock.lastCall?.[0]).toMatchObject(counted({ nonce: number, to: pay.toLowerCase(), amount: '500', yes: true }));
  // For one purchase nobody else holds it, and the leave in the dollars is for this contract alone.
  const token = { name: 'Dollars', version: '1', chainId: 84_532, verifyingContract: getAddress(DOLLARS) };
  const leave = { owner: getAddress(MINE), guard: at.guard, value: SHARED_LEAVE, nonce: 0n, deadline: 3n };
  for (const act of [heldCardTypedData(at, { ...card, holder: card.owner }), leaveTypedData(token, leave)]) {
    expect(await signs(act)).toBeNull();
    expect(ask).toHaveBeenLastCalledWith({ userId: ME, send: null });
  }
  expect(await signs(leaveTypedData(token, { ...leave, guard: getAddress(SHOP) }))).toBe('over day');
  ask.mockResolvedValueOnce({ no: 'over_day', left: '1', again: null });
  expect(await signs(heldCardTypedData(at, card))).toBe('over day');
});

it('makes the address of somebody’s Spending as the bank’s own test does', () => {
  // `the_address_of_ada` in crates/svc-bank/src/partner/pay_in.rs says the same.
  expect(testSpending('ada')).toBe('0x2abb9087d2ba51977377aeddf8bdfa0755fdf9ab');
});

it('starts with all of its settings or with none', async () => {
  const [url, secret] = ['http://127.0.0.1:4062', 's'.repeat(32)];
  const said = JSON.stringify({
    chainId: 84_532,
    token: DOLLARS,
    trading: [{ ...dollars, to: TRADING }],
    spending: 'TEST',
    savings: 'TEST',
  });
  const none = leavesFromSetting({ s2s: undefined, url: undefined, secret, dollars: said });
  expect(await whatLeaves(none)(ME, goes({ to: SHOP, value: '0x1' }))).toBeNull();
  // Where svc-savings puts them on a machine that practises, and who moves them there.
  const together = payTogetherAddress(payOnceAddress(DOLLARS));
  const savings = { at: savingsPlace(DOLLARS).address, runner: practiceRunner(secret).toLowerCase(), together };
  const set = leavesFromSetting({ s2s: undefined, url, secret, dollars: said });
  expect(set).toMatchObject({ dollars, own: { savings } });
  // The words of svc-savings itself: its plan and both of its rights, for the pool that it makes for this person.
  const pool = practicePoolPlace(DOLLARS, privateKeyToAddress(practiceKey('borrower', secret)), ME).address;
  const words = whatLeaves({ ...set, door: { ask } });
  const plan = { person: MINE, runner: practiceRunner(secret), pool, keep: 1n, most: 2n, number: 1n, endsAt: 3n };
  const rights = { owner: MINE, savings: savings.at, nonce: 0n, deadline: 3n };
  const token = { name: 'Dollars', version: '1', chainId: dollars.chainId };
  for (const { primaryType, message, domain } of [
    planTypedData({ chainId: dollars.chainId, savings: savings.at }, plan),
    ...[DOLLARS, pool].map((verifyingContract) => permitTypedData({ ...token, verifyingContract }, rights)),
  ]) {
    expect([primaryType, await words(ME, typed(primaryType, message, { ...domain }))]).toEqual([primaryType, null]);
    expect(await words(ME, typed(primaryType, { ...message, runner: SHOP, spender: SHOP }, { ...domain }))).toBe('over day');
  }
  // And what svc-personal-pay lets them sign, so that a part of a payment comes out of that pool.
  const at = { chainId: dollars.chainId, together },
    part = { payment: `0x${'5'.repeat(64)}`, person: MINE, from: { pool, amount: 1n, mostShares: 1n } } as const,
    takes = { person: MINE, together, nonce: 0n, deadline: 3n };
  for (const { primaryType, message, domain } of [
    fromSavingsTypedData(at, part),
    sharesTypedData({ ...token, verifyingContract: pool }, takes),
  ]) {
    expect([primaryType, await words(ME, typed(primaryType, message, { ...domain }))]).toEqual([primaryType, null]);
    expect(await words(ME, typed(primaryType, { ...message, pool: SHOP, spender: SHOP }, { ...domain }))).toBe('over day');
  }
  expect(await words(ME, goes({ to: pool, data: transfer(SHOP, 5n) }))).toBe('over day');
  expect(
    leavesFromSetting({ s2s: undefined, url, secret, dollars: said.replace('"savings":"TEST"', '"savings":null') }).own.savings,
  ).toBeNull();
  for (const missing of [
    { secret: undefined, dollars: said },
    { secret, dollars: undefined },
  ])
    expect(() => leavesFromSetting({ s2s: undefined, url, ...missing })).toThrow('protocol.money_unset');
  for (const wrong of [
    '',
    '{}',
    said.replace('TEST', 'live'),
    said.replace('"savings":"TEST"', '"savings":"live"'),
    said.replace(TRADING, 'somewhere'),
  ])
    expect(() => leavesFromSetting({ s2s: undefined, url, secret, dollars: wrong })).toThrow('protocol.dollars_invalid');
});
