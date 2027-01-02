// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { still } from '../../../base/still';
import type { Known, Plug } from '../../../plug';
import type { Money, MoneyOutcome, MoneyPreview, MoneyReviewed, Move, Way } from '../../../plug/money';
import type { DueBill, PaydayPlan } from '../../../plug/payday';
import type { FromTrading, SpendNow } from '../../../plug/spend';
import { HouseIs, type House } from '../../columns/kit';
import { PracticePlan } from './plan';
import { ReadyNow, afterBills } from './ready';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T,
  known = <T,>(value: T): Known<T> => ({ is: 'known', value, at: Date.now() }),
  key = 'pay-yourself:rule:week1',
  rent = partial<DueBill>({ id: 'r', name: 'Rent', amount: '300', dueAt: '2027-01-08T00:00:00.000Z', stage: 'waiting' }),
  plan: PaydayPlan = {
    weekly: true,
    paydayTo: 'wallet',
    rule: { cap: '25', earnings: 'share', weekday: 'friday', nextRunAt: '2027-01-15T00:00:00Z' },
    moves: [{ moveKey: key, owner: 'a', source: 'rule', amount: '413', status: 'prepared', venueNonce: null }],
    bills: [rent],
  };
const looked = (more: Partial<MoneyReviewed> = {}, arrives = '412'): MoneyReviewed =>
  partial<MoneyReviewed>({
    preview: partial<MoneyPreview>({ amount: '413', fee: '1', arrives }),
    must: [],
    words: 'Take 413 USDC out of trading.',
    ...more,
  });
let root: Root, el: HTMLElement;
const review = vi.fn<Money['review']>(),
  send = vi.fn<Money['send']>();
beforeEach(() => {
  root = createRoot((el = document.body.appendChild(document.createElement('div'))));
  review.mockReset().mockResolvedValue(looked());
  send.mockReset().mockResolvedValue({ result: 'accepted', move: 'one' });
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  el.remove();
});
async function draws({
  most = '9000',
  frozen = false,
  moves = [] as readonly Move[],
  may = (() => true) as () => boolean,
  of = plan,
  spends = known<SpendNow | null>(partial<SpendNow>({ now: '0', parts: [{ pocket: 'wallet', amount: '0' }] })),
} = {}): Promise<void> {
  const plug = partial<Plug>({
    mode: 'practice',
    money: partial<Money>({
      review,
      send,
      moves: still(known(moves)),
      ways: still(known([partial<Way>({ from: 'trading', to: 'wallet', asset: 'USDC', fee: '1' })])),
    }),
    spend: {
      trading: still(
        known<FromTrading | null>(partial<FromTrading>({ most, fee: '1', to: 'spending', words: 'Cover your BTC long first.' })),
      ),
      now: still(spends),
      mayLeave: may,
    },
    person: partial<NonNullable<Plug['person']>>({ standing: still(known({ is: frozen ? 'frozen' : 'open' })) as never }),
  });
  await act(async () =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug })}>
        <ReadyNow plan={of} />
      </HouseIs.Provider>,
    ),
  );
}
const buttons = (): string[] => [...el.querySelectorAll('button')].map((b) => b.textContent!);
const press = async (times = 1): Promise<void> =>
  act(async () => {
    for (let i = 0; i < times; i++) el.querySelector<HTMLButtonElement>('.pd-do .press:not(.quiet)')!.click();
  });

// Catches: a second press that sends the week again, and another amount signed than the button named.
it('one press sends this week’s payday into the wallet, once, under the name of that week', async () => {
  await draws();
  expect(el.textContent).toContain('Your $412.00 is ready');
  expect(el.textContent).toContain('$112.00 left after Rent, $300.00, due Fri');
  expect(buttons()).toEqual(['Move $412.00 to wallet']);
  expect(review).not.toHaveBeenCalled();
  await press(3);
  expect(review).toHaveBeenCalledExactlyOnceWith({ do: 'move', from: 'trading', to: 'wallet', asset: 'USDC', amount: '413', payday: key });
  expect(send).toHaveBeenCalledOnce();
  expect(buttons()).toEqual([]);
});
// Catches: a fee that rose between the page and the press, taken without a word.
it('asks again when something else would arrive than the button said, or an earlier move is open', async () => {
  review.mockResolvedValue(looked({ words: 'Take 413 USDC out of trading. 411 USDC arrives.' }, '411'));
  await draws();
  await press();
  expect(send).not.toHaveBeenCalled();
  expect(el.textContent).toContain('411 USDC arrives');
  await press();
  expect(send).toHaveBeenCalledOnce();
});
it('never goes past an earlier move of the same amount', async () => {
  review.mockResolvedValue(looked({ must: [{ must: 'accept', id: 'twin', words: 'Same amount a minute ago' }] as never }));
  await draws();
  await press();
  expect(buttons()).toEqual(['Back']);
  expect(send).not.toHaveBeenCalled();
});
// Catches: money that open trades need, or a frozen account's, offered with a button.
it('offers no press while nothing may leave, and says what waits', async () => {
  await draws({ most: '0' });
  expect(el.textContent).toBe('Your $412.00 is readyCover your BTC long first.');
  await draws({ frozen: true });
  expect(el.textContent).toContain('Your account is frozen');
  expect(buttons()).toEqual([]);
  await draws({ may: () => false });
  await press();
  expect(review).not.toHaveBeenCalled();
});
it('names what stays behind when only a part may leave', async () => {
  await draws({ most: '213' });
  expect(el.textContent).toContain('Your $212.00 is ready');
  expect(el.textContent).toContain('$200.00 stays in trading');
});
// Catches: "$188.00 short for Rent" when the connection drops, to somebody whose $1,000 lie in the wallet that can't be read at the moment.
it('says nothing of the bills while what they can spend can’t be read', async () => {
  const unread = partial<SpendNow>({ now: '0', parts: [{ pocket: 'wallet', amount: null }] });
  for (const is of ['known', 'old'] as const) {
    await draws({ of: { ...plan, bills: [{ ...rent, amount: '600' }] }, spends: { is, at: Date.now(), value: unread } });
    expect(el.textContent).toContain('Your $412.00 is ready');
    expect(el.textContent).not.toContain('Rent');
  }
});
it('follows it on its way instead of asking for it again, and leads on to paying', async () => {
  const on = (state: Move['state'], endedAt: number | null): Move =>
    partial<Move>({
      id: 'one',
      payday: key,
      state,
      endedAt,
      startedAt: Date.now(),
      amount: '413',
      arrives: '412',
      from: { where: 'trading' },
      to: { where: 'wallet' },
      now: { words: '', where: 'wallet' } as never,
    });
  await draws({ moves: [on('moving', null)] });
  expect(el.textContent).toContain('On its way to your wallet');
  expect(el.textContent).not.toContain('is ready');
  // Catches: a payday that has landed offered a second time, while the bank still has it on its plan.
  await draws({ moves: [on('arrived', Date.now())] });
  expect(el.textContent).not.toContain('is ready');
  expect(buttons()).toEqual(['Pay']);
  await draws({ moves: [on('arrived', Date.now())], of: { ...plan, moves: [] } });
  expect(el.textContent).toContain('In your wallet now');
  expect(buttons()).toEqual(['Pay']);
});
it('lets an answer that got lost be looked up and never sends again by itself', async () => {
  send.mockResolvedValue({ result: 'unanswered', move: 'one', words: 'It may have gone out.' } satisfies MoneyOutcome);
  await draws();
  await press();
  expect(el.textContent).toContain('It may have gone out.');
  expect(buttons()).toEqual([]);
});
it('counts the bills that nothing is set aside for, after what can be spent already', () => {
  // In another year the app names the year of that Friday too.
  vi.setSystemTime(Date.UTC(2027, 0, 2, 12));
  expect(afterBills('412', '100', [rent])).toBe('$212.00 left after Rent, $300.00, due Fri 8 Jan.');
  expect(afterBills('412', '300', [rent])).toBeNull();
  expect(afterBills('100', '0', [rent, { ...rent, id: 's' }])).toBe('$500.00 short for 2 bills, $600.00.');
  expect(afterBills('412', '0', [{ ...rent, stage: 'reserved' }])).toBeNull();
  expect(afterBills('412', null, [rent])).toBeNull();
});

/** The sheet of somebody who chose their Friday on the Saturday before, with `early` as the bank says it. */
async function sheet(early: PaydayPlan['early'], { inline = false, moves = [] as PaydayPlan['moves'], most = '9000' } = {}) {
  const editPayday = vi.fn<NonNullable<Plug['editPayday']>>(async () => true),
    rule = { cap: '50', earnings: 'fixed', weekday: 'friday', nextRunAt: '2027-01-08T00:00:00Z' },
    plug = partial<Plug>({
      mode: 'practice',
      payPlan: still(known<PaydayPlan>({ weekly: true, paydayTo: 'wallet', rule, moves, bills: [], early })),
      editPayday,
      money: partial<Money>({
        moves: still(known<readonly Move[]>([])),
        ways: still(known([partial<Way>({ from: 'trading', to: 'wallet', asset: 'USDC', fee: '1' })])),
      }),
      spend: {
        trading: still(known<FromTrading | null>(partial<FromTrading>({ most, fee: '1', to: 'wallet' }))),
        now: still(known<SpendNow | null>(partial<SpendNow>({ now: '0', parts: [{ pocket: 'wallet', amount: '0' }] }))),
        mayLeave: () => true,
      },
    });
  await act(async () =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug })}>
        <PracticePlan inline={inline} />
      </HouseIs.Provider>,
    ),
  );
  return editPayday;
}
const weekNow = (): HTMLButtonElement | undefined =>
  [...el.querySelectorAll('button')].find((b) => b.textContent!.includes('for this week now'));
// Catches: a Friday chosen today with nothing to press for a week, and a press that asks for it twice or under another rule.
it('offers this week at once, after the fee, and asks for it once', async () => {
  const edit = await sheet({ amount: '51' }, { inline: true });
  expect(weekNow()?.textContent).toBe('Pay yourself $50.00 for this week now');
  expect(el.textContent).toContain('after the $1.00 fee');
  await act(async () => {
    for (let i = 0; i < 3; i++) weekNow()!.click();
  });
  expect(edit).toHaveBeenCalledExactlyOnceWith({ kind: 'early', weekday: 'friday', cap: '50', earnings: 'fixed' });
  expect(el.textContent).toContain('Ready. Move it at the top of Money.');
});
// Catches: a press for cents that the fee eats, and "no new wins" of a week nobody could read.
it('says when this week made nothing, and nothing at all where it can’t be told', async () => {
  for (const amount of ['0', '1.004']) {
    await sheet({ amount });
    expect(el.textContent).toContain('No new wins to pay out this week yet.');
    expect(weekNow()).toBeUndefined();
  }
  for (const early of [null, undefined]) {
    await sheet(early);
    expect(el.textContent).not.toContain('this week');
  }
  // One that waits already is the only one.
  await sheet({ amount: '51' }, { moves: plan.moves });
  expect(weekNow()).toBeUndefined();
});
