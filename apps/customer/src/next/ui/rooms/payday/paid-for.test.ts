import { describe, expect, it } from 'vitest';
import type { Move } from '../../../plug/money.ts';
import type { PaydayPlan } from '../../../plug/payday.ts';
import { paidFor, walletPocket } from './paid-for.ts';
import { sentence } from './win-picture.ts';

const friday = Date.parse('2027-01-01T00:00:00Z');
const sent = {
  source: 'rule',
  owner: 'owner',
  status: 'sent',
  moveKey: 'pay-yourself:rule:weekly:1',
  amount: '951',
  venueNonce: '7',
  windowFrom: '2026-12-25T00:00:00Z',
  windowTo: new Date(friday).toISOString(),
};
const credit = {
  txHash: 'payment',
  amount: '950',
  status: 'available' as const,
  held: false,
  availableAt: new Date(friday + 60_000).toISOString(),
};
const plan: PaydayPlan = { weekly: true, rule: null, moves: [sent], credits: [credit] };
function payment(id: string, at: number, amount: string, change: Partial<Move> = {}): Move {
  return {
    id,
    kind: 'send',
    asset: 'USDC',
    amount,
    fee: '0',
    arrives: amount,
    from: { where: 'spending' },
    to: { where: 'outside', address: null, name: 'Private details' },
    startedAt: friday + at,
    endedAt: friday + at,
    state: 'arrived',
    late: false,
    now: { where: 'outside', words: 'Paid' },
    steps: [],
    expected: null,
    needs: null,
    problem: null,
    canStop: false,
    proof: null,
    words: 'Paid',
    ...change,
  };
}
const deposit = payment('withdrawal:7', 10_000, '951', {
  kind: 'withdraw',
  fee: '1',
  arrives: '950',
  from: { where: 'trading' },
  to: { where: 'spending' },
  proof: { words: 'Reference', value: 'payment', link: null },
});
const cafe = payment('spent:card:coffee', 90_000, '4.50');
const rent = payment('spent:bill:rent', 200_000, '800', { to: { where: 'outside', address: null, name: 'Rent' } });
const lights = payment('spent:bill:lights', 180_000, '15.25');
const balance = { value: '131.25', mayLeave: '131.25', read: 'known' as const };
const sums = { earned: '1085.176852' };
const rows = [deposit, rent, lights, cafe];

describe('What this win paid for', () => {
  it('uses the older dollar before Friday and opens exactly the paid lines, regardless of list order', () => {
    const win = paidFor(plan, rows, balance, sums);
    expect(win?.lines.map((x) => [x.id, x.part])).toEqual([
      [cafe.id, '3.5'],
      [lights.id, '15.25'],
      [rent.id, '800'],
    ]);
    expect(win?.free).toBe('131.25');
    expect(win?.payday).toBe('950');
    expect(win?.deposit).toBe('withdrawal:7');
    expect(sentence(win!.lines, false)).toBe('Friday’s pay helped cover my rent, a bill and a card purchase.');
    expect(sentence(win!.lines, true)).toBe('I put $818.75 of Friday’s pay toward my rent, a bill and a card purchase.');
  });
  it('does not attribute a bill on hold, before the credit or while a payment is unresolved', () => {
    const held = { ...rent, waits: '800', state: 'moving' as const, endedAt: null };
    expect(paidFor(plan, [deposit, held], { ...balance, value: '951', mayLeave: '151' }, sums)).toBeNull();
    expect(paidFor(plan, [deposit, { ...cafe, startedAt: friday + 20_000 }], { ...balance, value: '950' }, sums)).toBeNull();
    expect(paidFor(plan, [...rows, { ...held, waits: '1' }], balance, sums)).toBeNull();
    expect(
      paidFor(plan, [deposit, held, cafe], { ...balance, value: '946.50', mayLeave: '146.50' }, sums)?.lines.map((x) => x.part),
    ).toEqual(['3.5']);
  });
  it('uses net receipts once, omits the returned one and caps the final share', () => {
    const net = { ...cafe, amount: '1.01', arrives: '1.01' };
    const returned = payment('spent:card:meal', 95_000, '12.35', { returned: true, state: 'came back' });
    expect(
      paidFor(plan, [deposit, net, returned], { ...balance, value: '949.99', mayLeave: '949.99' }, sums)?.lines.map((x) => x.part),
    ).toEqual(['0.01']);
    expect(paidFor(plan, [...rows, rent], balance, sums)).toBeNull();
    expect(paidFor(plan, [deposit, net, returned], { ...balance, value: '900.01' }, sums)).toBeNull();
  });
  it('leaves out a mixed hold, a skipped week and ambiguous ordering', () => {
    const withWait = { ...cafe, waits: '0.01' };
    expect(paidFor(plan, [deposit, withWait, lights, rent], balance, sums)).toBeNull();
    const skipped = { ...sent, status: 'skipped' };
    expect(paidFor({ ...plan, moves: [skipped, sent] }, rows, balance, sums)).toBeNull();
    expect(paidFor(plan, [deposit, cafe, { ...lights, startedAt: cafe.startedAt }, rent], balance, sums)).toBeNull();
  });
  it('stops before another deposit and counts a withdrawal ahead of a payment', () => {
    const added = payment('spent:arrival:income', 120_000, '25', { from: { where: 'outside', address: null }, to: { where: 'spending' } });
    expect(paidFor(plan, [...rows, added], { ...balance, value: '156.25', mayLeave: '156.25' }, sums)).toBeNull();
    const moved = payment('spending:1', 80_000, '1', { to: { where: 'wallet' } });
    expect(paidFor(plan, [...rows, moved], { ...balance, value: '130.25', mayLeave: '130.25' }, sums)?.lines[0]?.part).toBe('4.5');
  });
  it('uses the sending browser’s id only when Activity resolves the same withdrawal and accounts for every hold', () => {
    const local = { ...deposit, id: 'on-this-browser' };
    const held = { ...rent, waits: '800', state: 'moving' as const, endedAt: null };
    const account = { ...balance, value: '946.50', mayLeave: '146.50' };
    const list = [local, held, cafe];
    expect(paidFor(plan, list, account, sums)).toBeNull();
    const win = paidFor(plan, list, account, sums, local.id);
    expect(win?.held.map((h) => h.part)).toEqual(['800']);
    expect(win?.lines.map((l) => l.part)).toEqual(['3.5']);
    expect(paidFor(plan, list, { ...account, mayLeave: '146.51' }, sums, local.id)).toBeNull();
    expect(paidFor(plan, [local, cafe], account, sums, local.id)).toBeNull();
  });
  // Catches: a receipt that never appears since payday goes into the own wallet (#22937), and one that gives Friday what something else paid.
  it('says what a payday into the own wallet paid for, and nothing once a dollar there can’t be told', () => {
    const owner = '0xAb',
      here = { ...plan, credits: [], moves: [{ ...sent, owner: '0xab' }] },
      out = (id: string, at: number, amount: string, more: Partial<Move> = {}) =>
        payment(id, at, amount, {
          from: { where: 'wallet' },
          to: { where: 'somebody', address: '0x1', name: '@bee' },
          paid: 'name',
          ...more,
        }),
      came = { ...deposit, to: { where: 'wallet' as const }, endedAt: friday + 60_000, proof: null },
      coffee = out('wallet:0xa:0', 90_000, '4.50', { paid: 'card' }),
      power = out('wallet:0xb:0', 120_000, '15.25', { paid: 'bill' }),
      friend = out('wallet:0xc:0', 150_000, '800'),
      pocket = { value: '131.25', mayLeave: '131.25', read: 'known' as const, address: owner },
      list = [friend, power, coffee, came];
    const { paid: _, ...bare } = friend,
      win = paidFor(here, list, pocket, sums);
    expect(win).toMatchObject({ into: 'wallet', deposit: came.id, payday: '950', free: '131.25', held: [] });
    expect(win?.lines.map((x) => [x.kind, x.part])).toEqual([
      ['card', '3.5'],
      ['bill', '15.25'],
      ['transfer', '800'],
    ]);
    // Another coin there changes nothing.
    expect(paidFor(here, [...list, out('wallet:0xd:0', 160_000, '1', { asset: 'ETH' })], pocket, sums)).toEqual(win);
    // How far a bill is at the partner who pays it changes nothing of what left the wallet (#23462).
    for (const state of ['moving', 'asking', 'came back'] as const)
      expect(paidFor(here, [friend, { ...power, state, partner: true }, coffee, came], pocket, sums), state).toEqual(win);
    expect(paidFor(here, [friend, { ...power, state: 'moving' }, coffee, came], pocket, sums)).toBeNull();
    for (const no of [
      // another wallet than the one that was paid
      paidFor(here, list, { ...pocket, address: '0xcd' }, sums),
      // a transfer to an address, a payment link and savings aren't spent
      paidFor(here, [came, coffee, bare], { ...pocket, value: '146.5', mayLeave: '146.5' }, sums),
      // something else came in, or the network took dollars too
      paidFor(
        here,
        [...list, out('wallet:0xe:0', 170_000, '5', { from: { where: 'outside', address: null }, to: { where: 'wallet' } })],
        pocket,
        sums,
      ),
      paidFor(here, [came, power, friend, { ...coffee, left: '4.51' }], pocket, sums),
    ])
      expect(no).toBeNull();
  });
  it('knows the dollars in the own wallet only when nothing else holds or moved them', () => {
    const now = { now: '131.25', atShop: null, stillComing: '0', bills: null, parts: [{ pocket: 'wallet' as const, amount: '131.25' }] },
      place = { read: 'known' as const, address: '0xab' },
      paid = { asset: 'USDC', where: 'wallet' as const, state: 'done' as const, move: 'wallet:0xa:0' },
      swapped = { asset: 'USDC', where: 'wallet' as const, state: 'done' as const },
      since = { lines: [paid], more: false };
    expect(walletPocket(place, now, since)).toEqual({ value: '131.25', mayLeave: '131.25', read: 'known', address: '0xab' });
    for (const no of [
      walletPocket(place, { ...now, promised: '5' }, since),
      walletPocket(place, { ...now, stillComing: '5' }, since),
      walletPocket(place, { ...now, parts: [{ pocket: 'wallet', amount: null }] }, since),
      walletPocket(place, now, { ...since, more: true }),
      walletPocket(place, now, { ...since, lines: [paid, swapped] }),
    ])
      expect(no).toBeNull();
  });
  it('requires the actual credited Friday transfer and a winning week covering the fee', () => {
    for (const other of [
      { ...sent, status: 'prepared' },
      { ...sent, source: 'manual' },
      { ...sent, venueNonce: '3' },
      { ...sent, amount: '950' },
    ])
      expect(paidFor({ ...plan, moves: [other] }, rows, balance, sums)).toBeNull();
    for (const c of [
      { ...credit, held: true },
      { ...credit, txHash: 'other' },
      { ...credit, amount: '949.99' },
      { ...credit, status: 'pending' as const },
    ])
      expect(paidFor({ ...plan, credits: [c] }, rows, balance, sums)).toBeNull();
    for (const earned of ['-0.01', '0', '950.999999']) expect(paidFor(plan, rows, balance, { earned })).toBeNull();
    expect(paidFor(plan, rows, { ...balance, read: 'old' }, sums)).toBeNull();
    expect(paidFor(plan, rows, balance, { ...sums, missingFees: 1 })).toBeNull();
  });
});
