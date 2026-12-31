import { expect, it } from 'vitest';
import { comesIn, leftOver, promised } from './first.ts';
import { figureOf } from './row.tsx';
import type { DueBill, PaydayPlan } from '../../../plug/payday.ts';
const bill = (stage: DueBill['stage'], amount: string, name = 'Rent'): DueBill => ({
  id: name,
  name,
  amount,
  dueAt: '2027-01-12T00:00:00Z',
  stage,
  receipt: null,
});
const said = (told: ReturnType<typeof promised>): string => told.under.map((x) => (typeof x === 'string' ? x : `$${x.of}`)).join('');
const rule = { weekday: 'friday', cap: '25', earnings: 'share', nextRunAt: '2027-01-08T00:00:00Z' };
const week = { moveKey: 'w1', owner: 'a', amount: '420.50', source: 'rule', status: 'prepared', venueNonce: null };
const plan = (some: Partial<PaydayPlan>): PaydayPlan => ({ weekly: true, rule: null, moves: [], bills: [], ...some });
it('takes a bill off what is left once, and only while it isn’t set aside', () => {
  expect(leftOver('700', [bill('reserved', '800')]).sum).toBe('700');
  const two = [bill('reserved', '800'), bill('waiting', '38.50', 'Internet')];
  expect(leftOver('700', two).sum).toBe('661.5');
  expect(said(leftOver('700', two))).toContain('once Internet is set aside');
  expect(promised(two).sum).toBe('838.5');
  expect(said(promised(two))).toBe('$38.5 of it isn’t set aside yet');
});
it('names what is short instead of an amount below zero', () => {
  const told = leftOver('20', [bill('waiting', '38.50')]);
  expect(told).toMatchObject({ sum: '18.5', name: 'Still missing' });
});
it('tells the last part of a cent as missing, and never as there', () => {
  const missing = leftOver('20.005', [bill('waiting', '38.50')]);
  expect(missing).toMatchObject({ sum: '18.495', missing: true });
  expect(figureOf(missing)).toBe('$18.50');
  expect(figureOf(leftOver('20.009', []))).toBe('$20.00');
});
it('says paused, also while an earlier week is still there', () => {
  expect(comesIn(plan({ rule: { ...rule, earnings: 'paused' }, moves: [week] })).words).toBe('Paused');
});
it('makes no zero of what can’t be read', () => {
  expect(promised(undefined).sum).toBeNull();
  expect(leftOver(null, []).sum).toBeNull();
  expect(leftOver(null, [bill('waiting', '5')]).words).toBe('Can’t be read');
  // Without Spending nothing is unread, and what a bill needs is missing all the same.
  expect(leftOver(undefined, []).words).toBe('Nothing yet');
  expect(leftOver(undefined, [bill('waiting', '5')])).toMatchObject({ sum: '5', name: 'Still missing' });
  expect(said(leftOver('700', undefined))).toContain('without knowing your bills');
});
it('counts neither a paid nor a cancelled bill, and says while one is being checked', () => {
  expect(promised([bill('paid', '5'), bill('cancelled', '6'), bill('cancelling', '7')]).sum).toBe('0');
  expect(said(leftOver('700', [bill('checking', '5')]))).toContain('while Rent is being checked');
});
it('says an amount comes in only when that amount waits for a yes', () => {
  expect(comesIn(plan({ rule, moves: [week] })).sum).toBe('420.50');
  expect(comesIn(plan({ rule }))).toMatchObject({ sum: null, words: '25%' });
  expect(comesIn(plan({ rule: { ...rule, earnings: 'fixed', cap: '500' } }))).toMatchObject({ sum: '500', name: 'Comes in, at most' });
  expect(comesIn(plan({ rule, moves: [{ ...week, status: 'skipped' }] })).words).toBe('25%');
  expect(comesIn(plan({ rule: { ...rule, earnings: 'legacy' }, moves: [week] })).words).toBe('On hold');
  expect(comesIn(plan({ rule: { ...rule, earnings: 'paused' } })).words).toBe('Paused');
  expect(comesIn(plan({ rule, paydayUnread: true })).words).toBe('Can’t be checked');
  expect(comesIn(plan({})).words).toBe('Nothing yet');
});
