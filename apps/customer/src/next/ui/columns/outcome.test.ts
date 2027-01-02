import { expect, test } from 'vitest';
import { carried } from '../../base/carried.ts';
import type { Move, Way } from '../../plug/money.ts';
import { listed, listedLine } from './cents-of.ts';
import { dueWords, feeAhead, feeOf, hasLeft, moveAmounts, outcomeOf, sumIn, whenEnded } from './outcome.ts';

const MARA = { where: 'somebody', address: '0x1234567890abcdef1234567890abcdef12345678', name: 'Mara' } as const;
const move = (x: Partial<Move> = {}): Move => ({
  id: 'm',
  kind: 'send',
  words: '',
  asset: 'USDC',
  amount: '25',
  fee: '1',
  arrives: '24',
  from: { where: 'trading' },
  to: MARA,
  startedAt: 0,
  endedAt: 1,
  state: 'arrived',
  late: false,
  now: { where: 'somebody', words: '' },
  steps: [],
  expected: null,
  needs: null,
  problem: null,
  canStop: false,
  proof: null,
  ...x,
});

test('a credit without a time stays complete and shows no time in the list', () => {
  const deposit = move({ kind: 'deposit', to: { where: 'trading' }, steps: [{ words: 'Arrived', state: 'done', at: null }] });
  expect(whenEnded(deposit)).toBe('');
  expect(whenEnded({ ...deposit, steps: [{ words: 'Arrived', state: 'done', at: 1 }] })).toBe(whenEnded(move()));
  expect(whenEnded(move())).not.toBe('');
});

test('what arrived leads, and what left stands under it with its fee', () => {
  expect(outcomeOf(move())).toEqual({
    lead: 'Mara received',
    figure: '$24.00',
    under: 'You paid $25.00, including the $1.00 fee',
    line: 'Mara received $24.00',
  });
  expect(outcomeOf(move({ kind: 'withdraw', to: { where: 'wallet' } }))).toMatchObject({
    lead: 'Arrived in your wallet',
    figure: '$24.00',
    under: '$25.00 left trading, including the $1.00 fee',
  });
});

// Catches: "$40.00 arrived in your wallet" and "0xc5f3…1527 received $15.00", for a friend's share of a dinner and a link they made themselves.
test('money between people says whom it came from, and a link is never called an address', () => {
  const SHE = { where: 'outside', address: MARA.address } as const,
    got = { kind: 'receive', to: { where: 'wallet' }, fee: '0', amount: '40', arrives: '40' } as const;
  expect(outcomeOf(move({ ...got, from: { ...SHE, name: '@mara' } }))).toMatchObject({
    lead: 'Arrived in your wallet',
    line: '$40.00 from @mara',
  });
  expect(outcomeOf(move({ ...got, from: { ...SHE, name: 'Your link' } })).line).toBe('$40.00 from your link');
  expect(outcomeOf(move({ ...got, from: SHE })).line).toBe('$40.00 arrived in your wallet');
  expect(
    outcomeOf(move({ from: { where: 'wallet' }, to: { ...MARA, name: 'Your link' }, fee: '0', amount: '15', arrives: '15' })),
  ).toMatchObject({
    lead: 'Arrived in your link',
    line: '$15.00 arrived in your link',
  });
});

// Catches: "$50,000.00 arrived at outside", for money that left to an address nobody told us (seen on a borrowed account, 27 Dec 2026).
test('an end without an address is told as a whole sentence', () => {
  const o = outcomeOf(move({ kind: 'withdraw', to: { where: 'outside', address: null } }));
  expect([o.lead, o.line]).toEqual(['Arrived at an outside address', '$24.00 arrived at an outside address']);
});

const FLIES = { state: 'moving', now: { where: 'on its way', words: 'On its way to Mara.' } } as const;
const HOME = { where: 'trading', words: '$25 is in your trading account.' } as const;

test('before it is there, it only should arrive', () => {
  expect(outcomeOf(move(FLIES)).lead).toBe('Mara should receive');
  expect(outcomeOf(move({ state: 'needs you', now: HOME }))).toEqual({
    lead: 'Waits for you',
    figure: '$24.00',
    under: 'You pay $25.00, including the $1.00 fee',
    line: '$24.00 to Mara',
  });
  expect(outcomeOf(move({ state: 'asking' })).under).toBe('If it went through: Mara should receive $24.00, after the $1.00 fee');
});

// Catches: "$25.00 to your wallet" for the seconds in which the exchange is asked, of which $24.00 arrives (seen on the phone, 25 Dec 2026).
test('the amount is the one that arrives from the press to the receipt, and never changes on the way', () => {
  const way = [
    { state: 'needs you', now: HOME },
    { state: 'moving', now: HOME },
    { state: 'asking', now: { where: 'not known', words: '' } },
    FLIES,
    { state: 'arrived' },
  ] as const;
  for (const to of [{ where: 'wallet' }, { where: 'spending' }, MARA] as const)
    for (const at of way) {
      const { figure, line } = outcomeOf(move({ ...at, to }));
      expect([figure, line.match(/\$[\d.]+/g)]).toEqual(['$24.00', ['$24.00']]);
      expect(carried(move({ ...at, to }))).toBe('24');
    }
  for (const state of ['came back', 'stopped'] as const)
    expect(outcomeOf(move({ state, now: HOME })).line).toBe('Not sent: $24.00 to Mara');
});

test('an amount nobody told is never what left', () => {
  for (const x of [{ state: 'arrived' }, FLIES] as const) {
    const o = outcomeOf(move({ ...x, fee: null, arrives: null }));
    expect(o.lead).toBe('Left trading');
    expect(o.under).toContain('known');
    expect(o.line).not.toContain('received');
  }
  expect(feeOf(move({ fee: null, arrives: null }))).toBe('Not known');
});

test('what never arrived is not told as received, and no fee is never claimed where a network was paid', () => {
  for (const state of ['came back', 'stopped'] as const)
    expect(outcomeOf(move({ state, now: HOME }))).toMatchObject({ lead: 'Still in trading', under: 'Mara received nothing' });
  expect(outcomeOf(move({ state: 'not credited', to: { where: 'trading' }, arrives: '0' })).figure).toBe('$25.00');
  const own = move({ from: { where: 'wallet' }, fee: '0', arrives: '25' });
  expect(feeOf(own)).toBe('The network’s own');
  expect(outcomeOf(own).under).toBe('You paid $25.00 and the network’s own fee');
  expect(feeOf(move({ asset: 'ETH', fee: '0', arrives: '25', also: { asset: 'USDC', amount: '0.4' } }))).toBe('$0.40');
});

test('one time, and only a clock’s', () => {
  const now = new Date(2026, 11, 24, 12).getTime();
  expect(dueWords(move({ ...FLIES, expected: now + 60 * 60_000 }), now)).toBe('Should arrive at 13:00');
  expect(dueWords(move(FLIES), now)).toBe('Arrival time unknown');
  expect(dueWords(move({ ...FLIES, inBlock: true }), now)).toBe('Received. For a few more minutes the network could still undo it.');
  expect(dueWords(move({ ...FLIES, late: true }), now)).toContain('Don’t send it again');
});

// Catches: "You paid $25.00" while the wallet is still asked to sign, and nothing is sent when the person says no.
test('nothing is told as paid before it has left', () => {
  const asked = move({ state: 'moving', now: { where: 'trading', words: 'Waiting for your wallet to sign.' }, expected: 1 });
  expect(hasLeft(asked)).toBe(false);
  expect(hasLeft(move(FLIES))).toBe(true);
  expect(outcomeOf(asked)).toMatchObject({
    lead: 'Mara should receive',
    figure: '$24.00',
    under: 'You pay $25.00, including the $1.00 fee',
  });
  expect(dueWords(asked)).toBe('Waiting for your wallet to sign.');
});

// Catches: money that was called back halfway, told to lie where it began.
test('a move that stopped halfway says where the money lies now', () => {
  const half = {
    from: { where: 'spending' },
    to: { where: 'trading' },
    kind: 'move',
    now: { where: 'wallet', words: '$25 is in your wallet.' },
  } as const;
  for (const state of ['came back', 'stopped'] as const) expect(outcomeOf(move({ ...half, state })).lead).toBe('Still in your wallet');
  expect(outcomeOf(move({ state: 'came back', now: { where: 'not known', words: '' } })).lead).toBe('It didn’t go through');
});

// Catches: a receipt of $24.01 for $24.005, or one satoshi more than a wallet holds, which nobody could then send. Both are rounding,
// and a rounded figure is as good a string as the exact one.
test('dollars stand to the last digit that moved, and never more of a coin than there is', () => {
  expect(['deposit', 'withdrawal', 'transfer', 'trade'].map((what) => listed(what, '-1024.005', true))).toEqual([
    '−$1,024.005',
    '−$1,024.005',
    '−$1,024.005',
    '−$1,024.01',
  ]);
  expect(listed('deposit', '1023.005', true)).toBe('+$1,023.005');
  // What a pool gives back is no round sum (#22797). Its line is in cents, never one too many, and no other move loses a digit by it.
  const saved = { what: 'transfer', savings: true } as const;
  expect(['93.930772', '1023.009999', '100', '0.004'].map((x) => listedLine(saved, x))).toEqual([
    '$93.93',
    '$1,023.00',
    '$100.00',
    '$0.004',
  ]);
  expect(listedLine({ what: 'transfer' }, '93.930772')).toBe('$93.930772');
  expect(['24', '0.125', '1024.005', '24.000001'].map((x) => sumIn('USDC', x))).toEqual(['$24.00', '$0.125', '$1,024.005', '$24.000001']);
  expect(['0.123456789', '836.965659', '0.000000019'].map((x) => sumIn('BTC', x))).toEqual([
    '0.12345678… BTC',
    '836.96565… BTC',
    '0.000000019 BTC',
  ]);
});

// Catches: "Fee: None" for a payment that costs its wallet nine cents on the network.
test.each([
  ['out of the wallet, reviewed', 'wallet', 'USDC', '0', { asset: 'ETH', amount: '0.0000519', worth: '0.0812' }, 'About $0.09'],
  ['for next to nothing', 'wallet', 'USDC', '0', { asset: 'ETH', amount: '0.000001', worth: '0.0016' }, 'Less than $0.01'],
  ['without a price', 'wallet', 'USDC', '0', { asset: 'ETH', amount: '0.0000519', worth: null }, 'About 0.0000519 ETH'],
  [
    'into Spending, which takes a dollar',
    'wallet',
    'USDC',
    '1',
    { asset: 'ETH', amount: '0.0000519', worth: '0.0812' },
    '$1.00 and about $0.09',
  ],
  ['before the review', 'wallet', 'USDC', '0', undefined, 'The network’s own'],
  [
    'the network’s own coin, kept back twice over',
    'wallet',
    'ETH',
    '0.0002',
    { asset: 'ETH', amount: '0.0001', worth: '0.2' },
    '0.0002 ETH at most',
  ],
  ['a fraction of a cent', 'trading', 'USDC', '0.001', undefined, '$0.001'],
  ['a fee in a coin', 'trading', 'ETH', '0.000002', undefined, '0.000002 ETH'],
  ['out of trading', 'trading', 'USDC', '1', undefined, '$1.00'],
  ['out of Spending', 'spending', 'USDC', '0', undefined, 'None'],
] as const)('the fee ahead says all that it costs: %s', (_what, from, asset, fee, gas, says) => {
  const way = { from, asset, legs: 1 } as Way;
  expect(feeAhead({ fee, way, ...(gas ? { gas } : {}) })).toBe(says);
});

// Catches: "and the network’s own fee" about a payment for which we paid the network.
test('what we send ourselves costs them nothing, before it leaves and after', () => {
  const sent = move({ from: { where: 'wallet' }, fee: '0', arrives: '25', state: 'arrived' });
  expect([outcomeOf({ ...sent, weSend: true }).under, feeOf({ ...sent, weSend: true })]).toEqual(['You paid $25.00, no fee', 'None']);
  expect([outcomeOf(sent).under, feeOf(sent)]).toEqual(['You paid $25.00 and the network’s own fee', 'The network’s own']);
});

test('a receipt for another account of yours never says it arrived here', () => {
  const deposit = move({ from: { where: 'wallet' }, to: { where: 'trading' }, elsewhere: true });
  expect(outcomeOf(deposit)).toMatchObject({
    lead: 'Arrived in another account of yours',
    line: '$24.00 arrived in another account of yours',
  });
});

// Catches: one wallet with two rules. By name a payment was there after nine seconds, and the same one to an address only minutes later.
test('what somebody is sent is received at once, and paid once nothing can undo it', () => {
  const names = (m: Move) => moveAmounts(m).at(-1)![0],
    there = move({ ...FLIES, inBlock: true });
  expect([outcomeOf(there).lead, names(there)]).toEqual(['Mara received', 'Received']);
  expect(names(move())).toBe('Paid');
  // By name it stands in the network's list at once, and the service says that it isn't for good yet.
  expect(names(move({ inBlock: true }))).toBe('Received');
  expect([outcomeOf(move(FLIES)).lead, names(move(FLIES))]).toEqual(['Mara should receive', 'Arrives']);
});

// Catches: "$199.669957 arrived in your wallet" on the phone's Money page (#22797). Its own page keeps every digit.
test('a savings move stands in a list in cents, and on its page to the last digit', () => {
  const back = move({
    kind: 'move',
    from: { where: 'savings' },
    to: { where: 'wallet' },
    amount: '199.669957',
    arrives: '199.669957',
    fee: '0',
    state: 'arrived',
  });
  expect(outcomeOf(back)).toMatchObject({ line: '$199.66 arrived in your wallet', figure: '$199.669957' });
  expect(outcomeOf({ ...back, from: { where: 'trading' } }).line).toBe('$199.669957 arrived in your wallet');
});

// Catches: a phone's list that cuts off who sent the coin for network fees, and a stranger's coin told the same way.
test('the coin we gave for network fees says so in a list, and who sent it stands under it', () => {
  const eth = { kind: 'receive', asset: 'ETH', amount: '0.001', fee: '0', arrives: '0.001', to: { where: 'wallet' } } as const,
    from = { where: 'outside', address: '0x1', name: 'INTAFACED' } as const;
  expect(outcomeOf(move({ ...eth, from, forFees: true }))).toMatchObject({
    line: '0.001 ETH for network fees',
    from: 'From INTAFACED',
    under: 'For network fees, from INTAFACED',
  });
  const other = outcomeOf(move({ ...eth, from: { where: 'outside', address: '0x1' } }));
  expect(other.line).toBe('0.001 ETH arrived in your wallet');
  expect(other.from).toBeUndefined();
});
