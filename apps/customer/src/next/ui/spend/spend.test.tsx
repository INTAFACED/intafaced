// @vitest-environment happy-dom
import { act, type JSX } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { still } from '../../base/still.ts';
import type { Account, Known, Market, Plug, Position } from '../../plug.ts';
import type { Place } from '../../plug/money.ts';
import type { PayNow } from '../../plug/pay.ts';
import type { Standing } from '../../plug/person.ts';
import type { FromTrading, SpendNow } from '../../plug/spend.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { Opens } from '../phone/opens.ts';
import { GlassSpend } from './glass.tsx';
import { PhoneSpend } from './phone.tsx';
import { useSpend } from './said.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T,
  known = <T,>(value: T): Known<T> => ({ is: 'known', value, at: Date.now() });
const NOW: SpendNow = {
    now: '1516.4',
    atShop: '312.4',
    stillComing: '0',
    bills: null,
    parts: [
      { pocket: 'spending', amount: '312.4' },
      { pocket: 'wallet', amount: '1204' },
    ],
  },
  TRADING: FromTrading = {
    most: '1021',
    arrives: '1020',
    fee: '1',
    to: 'spending',
    held: 'trades',
    reaches: true,
    words: null,
    next: { market: 'BTC-PERP', stop: '61200', first: false, more: '480' },
  };
let host: HTMLDivElement, root: Root;
beforeEach(() => {
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});
const opened = vi.fn();
function Shown({ phone }: { phone: boolean }): JSX.Element {
  const said = useSpend();
  return !said ? <i>none</i> : phone ? <PhoneSpend said={said} /> : <GlassSpend said={said} />;
}
function draw(
  now: Known<SpendNow | null>,
  trading: Known<FromTrading | null> = known(TRADING),
  phone = false,
  sides: readonly Position['side'][] = ['long'],
  person?: Plug['person'],
  today?: PayNow['today'],
): string {
  const plug = partial<Plug>({
    ...(person ? { person } : {}),
    ...(today ? { pay: partial<NonNullable<Plug['pay']>>({ now: still(known(partial<PayNow>({ today }))) }) } : {}),
    account: still(known(partial<Account>({}))),
    spend: { now: still(now), trading: still(trading), mayLeave: () => true },
    money: partial<NonNullable<Plug['money']>>({ places: still(known([partial<Place>({ where: 'trading', value: '3000' })])) }),
    markets: still(known([partial<Market>({ id: 'BTC-PERP', name: 'BTC', base: 'BTC', priceStep: () => '1' })])),
    positions: still(known(sides.map((side, i) => partial<Position>({ market: i ? 'ETH-PERP' : 'BTC-PERP', side })))),
  });
  act(() =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug, open: (_lane, _at, _id, page) => opened(page) })}>
        <Opens.Provider value={((page: unknown) => opened(page)) as never}>
          <Shown phone={phone} />
        </Opens.Provider>
      </HouseIs.Provider>,
    ),
  );
  return host.textContent ?? '';
}
const press = (words: string): void => act(() => [...host.querySelectorAll('button')].find((x) => x.textContent?.includes(words))!.click());

it.each([false, true])('says what can be spent, where it lies, and what trading could add (phone: %s)', (phone) => {
  const text = draw(known(NOW), known(TRADING), phone);
  expect(text).toContain('You can spend$1,516.40');
  expect(text).toContain('$312.40 in Spending');
  expect(text).toContain('$1,204.00 in your wallet');
  expect(text).toContain(
    'From Trading $1,021.00 · Fee $1 · You receive $1,020.00. Est. remaining margin covers each position to its stop loss',
  );
  press('Transfer from Trading');
  expect(opened).toHaveBeenLastCalledWith({ k: 'shift', from: 'trading', to: 'spending', amount: '1021' });
  press('Review BTC stop loss at 61,200 · $480.00 more available');
  expect(opened).toHaveBeenLastCalledWith({ k: 'sure', draft: { do: 'protect', market: 'BTC-PERP', stop: '61200', target: 'keep' } });
});
it('names a pocket that can’t be read, and offers no move of an unknown amount', () => {
  const text = draw(
    known({
      now: '100',
      atShop: null,
      stillComing: '0',
      bills: null,
      parts: [
        { pocket: 'spending', amount: null },
        { pocket: 'wallet', amount: '100' },
      ],
    }),
    known({
      most: null,
      arrives: null,
      fee: null,
      to: null,
      held: 'unread',
      reaches: false,
      words: 'I can’t see the account now.',
      next: null,
    }),
  );
  expect(text).toContain('Spending can’t be read right now');
  expect(text).toContain('I can’t see the account now.');
  // The "?" beside the figure only explains it.
  expect(host.querySelector('button:not(.manualMark)')).toBeNull();
});
it('says what is missing where a trade has no stop', () => {
  const text = draw(
    known(NOW),
    known({ ...TRADING, most: '0', arrives: '0', held: 'missing', reaches: false, words: 'BTC has no stop loss.', next: null }),
  );
  expect(text).toContain('No funds available from Trading. BTC has no stop loss.');
});
// Catches: "Est. remaining margin covers each position to its stop loss" over a trade that has none, where something can still be added beside it.
it('never says that a trade without a stop reaches it, and says what stays behind for it', () => {
  const words = 'Your BTC trade has no stop loss, so up to $100.50 stays behind it.';
  const text = draw(known(NOW), known({ ...TRADING, most: '95', arrives: '94', held: 'missing', reaches: false, words, next: null }));
  expect(text).toContain(`From Trading $95.00 · Fee $1 · You receive $94.00. ${words}`);
  expect(text).not.toContain('remaining margin covers');
  // The exchange lets go of less than the trades could spare, so nothing is held back for it.
  const line = 'Your BTC trade has no stop loss.';
  const free = draw(known(NOW), known({ ...TRADING, most: '95', arrives: '94', held: 'free', reaches: false, words: line, next: null }));
  expect(free).toContain(`From Trading $95.00 · Fee $1 · You receive $94.00. ${line}`);
  expect(free).not.toContain('remaining margin covers');
});
it('says where the money is when nothing of it can be spent, and says so while trading is still read', () => {
  const none = known<SpendNow>({ now: '0', atShop: null, stillComing: '0', bills: null, parts: [{ pocket: 'wallet', amount: '0' }] });
  const text = draw(none, { is: 'loading' });
  expect(text).toContain('You can spend$0.00');
  expect(text).toContain('Your money is in Trading. Transfer it out to spend it');
  expect(text).toContain('Checking available funds in Trading…');
  expect(host.querySelector('button:not(.manualMark)')).toBeNull();
  // Whoever has dollars there reads what they wait for, and not that there is nothing.
  const waits = draw(
    known({ now: '0', atShop: null, stillComing: '0', noFee: '250.75', bills: null, parts: [{ pocket: 'wallet', amount: '0' }] }),
  );
  expect(waits).toContain('You can spend$0.00$250.75 in your wallet waits for the network’s fee');
  expect(waits).not.toContain('Nothing to pay with');
});
it('never writes a sum that isn’t known, or an old one as if it were of now', () => {
  expect(draw({ is: 'loading' })).toContain('You can spend…');
  expect(draw({ is: 'unknown', why: 'What you can spend can’t be read right now.' })).toContain('–What you can spend can’t be read');
  expect(draw({ is: 'old', value: NOW, at: Date.now() - 3_600_000, since: Date.now() - 3_600_000 } as Known<SpendNow>)).toMatch(
    /^You could spend /,
  );
});
it('names what is on its way, and leaves it out of the sum', () => {
  expect(draw(known({ ...NOW, promised: '80' }))).toContain('$80.00 is promised already');
  const text = draw(known({ ...NOW, stillComing: '499' }));
  expect(text).toContain('You can spend$1,516.40');
  expect(text).toContain('$499.00 is on its way');
});
// Catches: a figure of $1,516.40 while $100 can go, or other words for it than Pay has.
it('puts what can go now in the figure, says the limit or the stop that keeps the rest, and nothing where nothing does', () => {
  const soon = Date.now() + 2 * 3_600_000;
  for (const phone of [false, true]) {
    expect(draw(known({ ...NOW, today: '100' }), known(TRADING), phone)).toMatch(
      /^You can spend now\$100\.00\$1,516\.40 is there in all\. Your limit for 24 hours holds back \$1,416\.40 for now\. ?\$312\.40 in Spending/,
    );
    const day = { left: '100', more: { from: soon, amount: '50' } };
    expect(draw(known({ ...NOW, today: '100' }), known(TRADING), phone, ['long'], undefined, day)).toMatch(
      /holds back \$1,416\.40\. \$50\.00 of it can go from /,
    );
    // Catches: "At most $100.00 can leave in 24 hours, so …" to somebody who has used some of it, and "for now" to somebody who hasn't.
    const whole = (left: string): string =>
      draw(known({ ...NOW, today: '100' }), known(TRADING), phone, ['long'], undefined, { left, limit: '100', more: null });
    expect(whole('100')).toContain('At most $100.00 can leave in 24 hours, so $1,416.40 has to wait.');
    expect(whole('99')).toContain('holds back $1,416.40 for now.');
    // Spending has a limit of its own: when the wallet's lets more go says nothing about this sum.
    expect(draw(known({ ...NOW, today: '412.4' }), known(TRADING), phone, ['long'], undefined, { ...day, limit: '100' })).toContain(
      'holds back $1,104.00 for now.',
    );
    expect(draw(known({ ...NOW, today: '0' }), known(TRADING), phone)).toMatch(
      /^You can spend now\$0\.00.*limit for 24 hours holds back \$1,516\.40 for now\./,
    );
    expect(draw(known({ ...NOW, today: '0', stopped: true }), known(TRADING), phone)).toMatch(
      /^You can spend now\$0\.00\$1,516\.40 is there in all\. You stopped payments, so nothing goes out\./,
    );
    expect(draw(known({ ...NOW, today: '312.4', stopped: true }), known(TRADING), phone)).toMatch(
      /^You can spend now\$312\.40.*You stopped payments from your wallet, so only Spending pays\./,
    );
    // Catches: "From Trading $1,021.00" under "$0.00", where bringing it over lets nobody spend more.
    expect(draw(known({ ...NOW, today: '0' }), known(TRADING), phone)).not.toMatch(/Trading|Transfer from Trading/);
    const one = { ...NOW, parts: NOW.parts.filter(({ pocket }) => pocket === 'wallet') };
    expect(draw(known({ ...one, today: '0' }), known(TRADING), phone)).toMatch(/for now\. ?All of it is in your wallet/);
    const free = draw(known(one), known(TRADING), phone);
    expect(free).not.toContain('limit');
    expect(free).toMatch(/\$1,516\.40 ?In your wallet.*From Trading/);
  }
  // What could go an hour ago says nothing about now.
  const old = { is: 'old', value: { ...NOW, today: '100' }, at: Date.now() - 3_600_000, since: Date.now() - 3_600_000 } as Known<SpendNow>;
  const then = draw(old);
  expect(then).toMatch(/^You could spend .*\$100\.00\$1,516\.40 was there in all\. Your limit for 24 hours kept the rest\. /);
  expect(then).not.toMatch(/You can spend|holds back|can go/);
});
// Catches: "You can spend $1,516.40" and "Transfer from Trading" on an account whose owner has frozen it, where every press is then refused.
it('promises nothing while the account is frozen, and still says where the money is', async () => {
  const of = (is: Standing['is']) => partial<NonNullable<Plug['person']>>({ standing: still(known(partial<Standing>({ is }))) });
  vi.useFakeTimers();
  try {
    for (const phone of [false, true])
      for (const is of ['open', 'frozen'] as const) {
        const seen = (): string => draw(known({ ...NOW, today: '100' }), known(TRADING), phone, ['long'], of(is));
        seen();
        await act(async () => void (await vi.advanceTimersByTimeAsync(5_000)));
        const text = host.textContent ?? '';
        if (is === 'open') expect(text).toMatch(/^You can spend now\$100\.00.*Your limit for 24 hours /);
        else
          expect(text).toMatch(
            /^You can spend\$0\.00Your account is frozen, so nothing goes out\. ?\$312\.40 in Spending(, )?\$1,204\.00 in your wallet$/,
          );
      }
  } finally {
    vi.useRealTimers();
  }
});
it('says what lies aside for bills, so that nobody looks for it in the sum', () => {
  const rent = { amount: '900', many: 1, name: 'Rent', due: Date.UTC(2027, 0, 1) };
  expect(draw(known({ ...NOW, bills: rent }))).toContain('$900.00 is set aside for Rent on 1 Jan');
  expect(draw(known({ ...NOW, bills: { ...rent, many: 3 } }), known(TRADING), true)).toContain('$900.00 is set aside for 3 bills');
});
it.each([
  [['short'], 'its stop loss'],
  [['short', 'short'], 'its stop loss'],
  [['long', 'short'], 'its stop loss'],
  [['short', 'long'], 'its stop loss'],
] as const)('uses stop loss for long, short and mixed positions (%s)', (sides, name) => {
  expect(draw(known(NOW), known({ ...TRADING, next: null }), false, sides)).toMatch(
    new RegExp(`Est. remaining margin covers each position to ${name}(?! or)`),
  );
});
it('promises nothing about trades where none is open', () => {
  expect(draw(known(NOW), known({ ...TRADING, next: null }), false, [])).toMatch(
    /Fee \$1 · You receive \$1,020\.00 Transfer from Trading$/,
  );
});
it('leaves the room as it is for whoever has no account here', () => {
  expect(draw(known(null))).toBe('none');
});
