import { expect, it } from 'vitest';
import { comesIn, figureOf, leftOver, moneyOf, promised, type Money } from './first.ts';
import { paydayLine } from './index.tsx';
import type { FromTrading } from '../../../plug/spend.ts';
import type { DueBill, PaydayPlan } from '../../../plug/payday.ts';
const bill = (stage: DueBill['stage'], amount: string, name = 'Rent'): DueBill => ({
  id: name,
  name,
  amount,
  dueAt: '2027-01-12T00:00:00Z',
  stage,
  receipt: null,
});
const known = <T>(value: T): { is: 'known'; value: T; at: number } => ({ is: 'known', value, at: 0 });
const lies = (inHand: Money['inHand'], more: Partial<Money> = {}): Money => ({ inHand, fromPayday: undefined, enRoute: '0', ...more });
const said = (told: ReturnType<typeof promised>): string => told.under.map((x) => (typeof x === 'string' ? x : `$${x.of}`)).join('');
const rule = { weekday: 'friday', cap: '25', earnings: 'share', nextRunAt: '2027-01-08T00:00:00Z' };
const week = { moveKey: 'w1', owner: 'a', amount: '420.50', source: 'rule', status: 'prepared', venueNonce: null };
const plan = (some: Partial<PaydayPlan>): PaydayPlan => ({ weekly: true, rule: null, moves: [], bills: [], ...some });
it('takes a bill off what is left once, and only while it isn’t set aside', () => {
  expect(leftOver(lies('700'), [bill('reserved', '800')]).sum).toBe('700');
  const two = [bill('reserved', '800'), bill('waiting', '38.50', 'Internet')];
  expect(leftOver(lies('700'), two).sum).toBe('661.5');
  expect(said(leftOver(lies('700'), two))).toContain('once Internet is set aside');
  expect(promised(two).sum).toBe('838.5');
  expect(said(promised(two))).toBe('$38.5 of it isn’t set aside yet');
  // Catches: "No bill is waiting to be paid" over a rent that was noted as a reminder.
  expect(said(promised([], 1))).toBe('Nothing set aside. Reminders aren’t counted');
  expect(said(promised([]))).toBe('No bill is waiting to be paid');
});
it('names what is short instead of an amount below zero', () => {
  const told = leftOver(lies('20'), [bill('waiting', '38.50')]);
  expect(told).toMatchObject({ sum: '18.5', name: 'Still missing' });
  // Catches: another sum for the same bill than beside an order, without a word about what it counts.
  expect(said(leftOver(lies('20', { to: 'wallet' }), [bill('waiting', '38.50', 'Rent')]))).toBe('outside trading, for Rent');
});
it('tells the last part of a cent as missing, and never as there', () => {
  const missing = leftOver(lies('20.005'), [bill('waiting', '38.50')]);
  expect(missing).toMatchObject({ sum: '18.495', missing: true });
  expect(figureOf(missing)).toBe('$18.50');
  expect(figureOf(leftOver(lies('20.009'), []))).toBe('$20.00');
});
it('says paused, also while an earlier week is still there', () => {
  expect(comesIn(plan({ rule: { ...rule, earnings: 'paused' }, moves: [week] })).words).toBe('Paused');
});
it('makes no zero of what can’t be read', () => {
  expect(promised(undefined).sum).toBeNull();
  expect(leftOver(lies(null), []).sum).toBeNull();
  expect(leftOver(lies(null), [bill('waiting', '5')]).words).toBe('Can’t be read');
  // Without Spending nothing is unread, and what a bill needs is missing all the same.
  expect(leftOver(lies(undefined), []).words).toBe('Nothing yet');
  expect(leftOver(lies(undefined), [bill('waiting', '5')])).toMatchObject({ sum: '5', name: 'Still missing' });
  expect(said(leftOver(lies('700'), undefined))).toContain('without knowing your bills');
});
it('doesn’t call Spending empty beside a copied account, nor a bill short of money nobody counted', () => {
  const beside = moneyOf(plan({}), known(null), { is: 'loading' });
  for (const bills of [[], [bill('waiting', '38.50')], undefined])
    expect(leftOver(beside, bills)).toMatchObject({ sum: null, words: 'Not counted', under: [expect.stringContaining('copied account')] });
  // Somebody who has no Spending at all still hears that.
  const none = moneyOf(plan({}), known({ now: '5', atShop: null, stillComing: '0', bills: null, parts: [] }), { is: 'loading' });
  expect(leftOver(none, []).words).toBe('Nothing yet');
});
it('doesn’t say “to spend” while they have stopped payments, and does again once a part can go', () => {
  const at = (today: string) =>
      moneyOf(
        { ...plan({}), paydayTo: 'wallet' },
        known({ now: '50', today, stopped: true, atShop: null, stillComing: '0', bills: null, parts: [] }),
        {
          is: 'loading',
        },
      ),
    stops = 'You stopped payments, so nothing goes out.';
  for (const bills of [[], [bill('waiting', '5')], undefined]) expect(said(leftOver(at('0'), bills))).toBe(stops);
  expect(leftOver(at('0'), []).sum).toBe('50');
  expect(said(leftOver(at('20'), []))).toBe('to spend. Now, with payments stopped: $20');
});
// Catches: "$2,999.00 to spend" here, while Money says that the limit lets $1,000.00 go (#22998).
it('says what the 24-hour limit lets go, as soon as that is less than what is left', () => {
  const at = (today?: string) =>
    moneyOf(
      { ...plan({}), paydayTo: 'wallet' },
      known({ now: '2999', ...(today ? { today } : {}), atShop: null, stillComing: '0', bills: null, parts: [] }),
      { is: 'loading' },
    );
  expect(leftOver(at('1000'), []).sum).toBe('2999');
  expect(said(leftOver(at('1000'), []))).toBe('to spend. Now, within your 24-hour limit: $1000');
  expect(said(leftOver(at('1000'), undefined))).toBe('to spend, without knowing your bills. Now, within your 24-hour limit: $1000');
  expect(said(leftOver(at('1000'), [bill('waiting', '800')]))).toBe('to spend, after Rent. Now, within your 24-hour limit: $1000');
  // The bill leaves less than the limit lets go, so the limit holds nothing of it back.
  expect(said(leftOver(at('1000'), [bill('waiting', '1999')]))).toBe('to spend, after Rent');
  expect(said(leftOver(at(), []))).toBe('to spend');
  // Spending isn't under the wallet's limit.
  expect(said(leftOver({ ...at('1000'), to: 'spending' }, []))).toBe('free in Spending');
});
it('counts neither a paid nor a cancelled bill, and says while one is being checked', () => {
  expect(promised([bill('paid', '5'), bill('cancelled', '6'), bill('cancelling', '7')]).sum).toBe('0');
  expect(said(leftOver(lies('700'), [bill('checking', '5')]))).toContain('while Rent is being checked');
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

const spendable = known({
  now: '647.90',
  atShop: null,
  stillComing: '0',
  bills: null,
  parts: [{ pocket: 'spending' as const, amount: '647.90' }],
});
const trading = (some: Partial<FromTrading> = {}) =>
  known<FromTrading>({
    most: '10000',
    arrives: '9999',
    fee: '1',
    to: 'spending',
    held: 'free',
    reaches: false,
    words: null,
    next: null,
    ...some,
  });
const studio = [bill('reserved', '838.50'), bill('waiting', '900', 'Studio')];
it('counts a payday that covers the bill, after its fee, and says that it needs a yes', () => {
  const friday = plan({ rule, moves: [{ ...week, amount: '422.855871' }], bills: studio });
  const money = moneyOf(friday, spendable, trading());
  expect(money.fromPayday).toBe('421.855871');
  const told = leftOver(money, studio);
  expect(told.name).toBeUndefined();
  expect(figureOf(told)).toBe('$169.75');
  expect(said(told)).toBe('once you confirm. That covers Studio too');
  expect(figureOf(comesIn(friday, money))).toBe('$421.85');
  const line = { is: 'known' as const, at: 0, value: friday };
  expect(paydayLine(line, Date.parse('2027-01-01T00:00:00Z'), told)).toBe('Covers Studio, once you confirm');
});
it('says what is missing even with the payday, and leaves out one whose fee or way isn’t known', () => {
  const friday = plan({ rule, moves: [{ ...week, amount: '253.10' }], bills: studio });
  // The fee alone keeps it from being enough: 252.10 is needed, and 252.10 arrives. One cent less doesn't cover it.
  expect(leftOver(moneyOf(friday, spendable, trading()), studio)).toMatchObject({ sum: '0', covers: 'Studio' });
  const less = plan({ rule, moves: [{ ...week, amount: '253.09' }], bills: studio });
  const short = leftOver(moneyOf(less, spendable, trading()), studio);
  expect(short).toMatchObject({ name: 'Still missing', sum: '0.01' });
  expect(said(short)).toContain('even with this week');
  for (const unknown of [trading({ fee: null }), trading({ to: 'wallet' }), trading({ most: null })]) {
    const told = leftOver(moneyOf(friday, spendable, unknown), studio);
    expect(told).toMatchObject({ name: 'Still missing', sum: '252.1' });
    expect(said(told)).toContain('before this week');
  }
  // Open trades hold back a part of it: only what may leave counts.
  expect(moneyOf(friday, spendable, trading({ most: '100' })).fromPayday).toBe('99');
});
it('names what is on its way once it was sent, and doesn’t count it yet', () => {
  const told = leftOver(lies('647.90', { enRoute: '421.85' }), studio);
  expect(told).toMatchObject({ name: 'Still missing', sum: '252.1' });
  expect(said(told)).toContain('$421.85 is on its way');
});

it('promises no payday while the account is frozen', () => {
  const ready = plan({ rule, moves: [week] });
  for (const told of [
    comesIn(ready, { halted: true }),
    leftOver(lies('700', { fromPayday: '300', halted: true }), [bill('waiting', '900')]),
  ])
    expect(said(told)).toContain('once your account is unfrozen and you confirm');
});
// Catches: "to spend" over money that a freeze holds.
it('calls nothing spendable while the account is frozen', () => {
  const told = leftOver(lies('700', { halted: true }), [bill('reserved', '20')]);
  expect(told.sum).toBe('700');
  expect(said(told)).toContain('Frozen until you open your account');
  expect(said(leftOver(lies('700', { halted: true }), [bill('waiting', '20')]))).not.toContain('to spend');
});
