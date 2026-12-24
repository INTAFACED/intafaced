import { expect, test } from 'vitest';
import type { Move } from '../../plug/money.ts';
import { dueWords, feeOf, outcomeOf } from './outcome.ts';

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

test('before it is there, it only should arrive', () => {
  expect(outcomeOf(move({ state: 'moving' })).lead).toBe('Mara should receive');
  const waits = outcomeOf(move({ state: 'needs you' }));
  expect(waits.figure).toBe('$25.00');
  expect(waits.under).toBe('Mara should receive $24.00, after the $1.00 fee');
  expect(outcomeOf(move({ state: 'asking' })).under).toBe('If it went through: Mara should receive $24.00, after the $1.00 fee');
});

test('an amount nobody told is never what left', () => {
  for (const state of ['arrived', 'moving'] as const) {
    const o = outcomeOf(move({ state, fee: null, arrives: null }));
    expect(o.lead).toBe('Left trading');
    expect(o.under).toContain('known');
    expect(o.line).not.toContain('received');
  }
  expect(feeOf(move({ fee: null, arrives: null }))).toBe('Not known');
});

test('what never arrived is not told as received, and no fee is never claimed where a network was paid', () => {
  for (const state of ['came back', 'stopped'] as const)
    expect(outcomeOf(move({ state }))).toMatchObject({ lead: 'Still in trading', under: 'Mara received nothing' });
  expect(outcomeOf(move({ state: 'not credited', to: { where: 'trading' }, arrives: '0' })).figure).toBe('$25.00');
  const own = move({ from: { where: 'wallet' }, fee: '0', arrives: '25' });
  expect(feeOf(own)).toBe('The network’s own');
  expect(outcomeOf(own).under).toBe('You paid $25.00 and the network’s own fee');
  expect(feeOf(move({ asset: 'ETH', fee: '0', arrives: '25', also: { asset: 'USDC', amount: '0.4' } }))).toBe('$0.40');
});

test('one time, and only a clock’s', () => {
  const now = new Date(2026, 11, 24, 12).getTime();
  expect(dueWords(move({ state: 'moving', expected: now + 60 * 60_000 }), now)).toBe('Should arrive at 13:00');
  expect(dueWords(move({ state: 'moving' }), now)).toBe('When it arrives isn’t known');
  expect(dueWords(move({ state: 'moving', late: true }), now)).toContain('Don’t send it again');
});
