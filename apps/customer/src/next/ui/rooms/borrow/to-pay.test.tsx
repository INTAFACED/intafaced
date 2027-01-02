// @vitest-environment happy-dom
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { still } from '../../../base/still.ts';
import type { Account, Dec, Plug, Position } from '../../../plug.ts';
import type { PayAsking } from '../../../plug/pay.ts';
import type { BorrowNow, BorrowPart } from '../../../plug/rooms/borrow.ts';
import { HouseIs } from '../../columns/kit.tsx';
import { Lend, type Borrow } from './parts.tsx';
import { LoanFor, ToPay, type Lacks } from './to-pay.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
const always = <T,>(value: T) => ({ read: () => value, watch: () => () => undefined });
const now: BorrowNow = {
  asset: 'USDC',
  owed: '0',
  cost: '0',
  changes: 3,
  since: 10,
  yearly: '0.05',
  most: '0.2',
  least: '20',
  coins: [{ coin: 'BTC', free: '0.1', behind: '0', price: '60000', room: '1200', soldBelow: '0.165', sellsAt: '0.75' }],
  sells: null,
  mayLeave: '0',
};
const LACKS: Lacks = { leaves: '31', fee: '1', has: '0' };
/** A thumb on it for so long. */
const hold = async (button: HTMLButtonElement, ms: number) => {
  vi.useFakeTimers({ toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout'] });
  vi.stubGlobal('requestAnimationFrame', (run: () => void) => setTimeout(run, 16));
  vi.stubGlobal('cancelAnimationFrame', (id: never) => clearTimeout(id));
  const hand = (type: string) => {
    const e = new PointerEvent(type, { bubbles: true, pointerId: 1 });
    Object.defineProperty(e, 'timeStamp', { value: performance.now() });
    return e;
  };
  await act(async () => void button.dispatchEvent(hand('pointerdown')));
  await act(async () => vi.advanceTimersByTimeAsync(ms));
  await act(async () => void window.dispatchEvent(hand('pointerup')));
  vi.unstubAllGlobals();
  vi.useRealTimers();
};
interface Case {
  readonly most?: Dec | null;
  readonly now?: Partial<BorrowNow>;
  readonly lacks?: Lacks;
  readonly standing?: 'open' | 'frozen' | 'unknown' | null;
  readonly open?: ReturnType<BorrowPart['open']['read']>;
  /** When Trading was read, and how many trades are open. */
  readonly readAt?: number;
  readonly trades?: number;
}
async function draw({ most = '500', now: more = {}, lacks = LACKS, standing = 'open', open = null, readAt = 11, trades = 0 }: Case) {
  const borrow = vi.fn<BorrowPart['borrow']>().mockResolvedValue(null),
    part = vi.fn(async () =>
      partial<BorrowPart>({
        owner: always<string | null>('one'),
        now: still({ is: 'known', at: 1, value: { ...now, ...more } }),
        open: always(open),
        toPay: { most: still({ is: 'known', at: 0, value: most }), set: () => true },
        borrow,
      }),
    ),
    plug = partial<Plug>({
      account: still({ is: 'known', at: readAt, value: partial<Account>({}) }),
      positions: still({ is: 'known', at: readAt, value: Array.from({ length: trades }, () => partial<Position>({})) }),
      person: partial<NonNullable<Plug['person']>>({
        standing: still(
          standing === null
            ? { is: 'loading' }
            : standing === 'unknown'
              ? { is: 'unknown', why: '' }
              : { is: 'known', at: 1, value: { is: standing } as never },
        ),
      }),
      more: partial<NonNullable<Plug['more']>>({ rooms: still({ is: 'known', at: 1, value: [{ name: 'borrow' }] as never }), part }),
    }),
    host = document.body.appendChild(document.createElement('div')),
    root = createRoot(host);
  await act(async () =>
    root.render(
      <HouseIs.Provider value={partial<ComponentProps<typeof HouseIs.Provider>['value']>({ plug })}>
        <LoanFor lacks={lacks} />
      </HouseIs.Provider>,
    ),
  );
  const text = host.textContent ?? '',
    button = host.querySelector('button');
  return { text, button, borrow, host, end: () => act(() => root.unmount()) };
}

// Catches: a loan that brings too little for the bill, costs something unsaid, or is signed for another sum than the one that was read.
it('borrows what the bill lacks and the dollar of its transfer, and says what it costs and when the coin would be sold', async () => {
  const page = await draw({});
  for (const words of [
    'You borrow$31.00',
    'Transfer fee$1.00',
    'You pay back$31.00 plus interest',
    '5% a year',
    '0.00263501 BTC as collateral',
  ])
    expect(page.text).toContain(words);
  // $31.00 over 0.00263501 BTC, of which three quarters hold it: below $15,687, rounded up, as the Borrow room says it.
  expect(page.text).toMatch(/Liquidation if BTC falls below \$15,687, 73% from here\./);
  // A debt takes the hold of a payment, and never one press.
  expect(page.button!.textContent).toContain('Hold to borrow $31.00');
  await act(async () => page.button!.click());
  await hold(page.button!, 200);
  expect(page.borrow).not.toHaveBeenCalled();
  await hold(page.button!, 900);
  expect(page.borrow.mock.calls).toEqual([[{ amount: '31', coin: 'BTC', behind: '0.00263501', changes: 3 }]]);
  page.end();
});

// Catches: a loan while their own free dollars still lie in Trading, or the least loan taken for the sum that was missing.
it('counts what is free in Trading first, and says when the least loan brings more than is missing', async () => {
  const page = await draw({ lacks: { leaves: '31', fee: '1', has: '24.559' } });
  for (const words of ['You borrow$20.00', 'Free in Trading$24.55', '$20.00 is the minimum, so $13.55 of it stays in Trading.'])
    expect(page.text).toContain(words);
  page.end();
});

// Catches: a loan offered to somebody who never switched it on, whose account is frozen or may be, or beyond what they allowed.
it('offers none while it is off, the account is frozen or unread, or the limit would be passed', async () => {
  for (const one of [{ most: null }, { standing: 'frozen' }, { standing: null }, { standing: 'unknown' }] satisfies Case[]) {
    const page = await draw(one);
    expect(page.text).toBe('');
    page.end();
  }
  const over = await draw({ most: '60', now: { owed: '29.995' } });
  expect(over.text).toBe('A $31.00 loan would go over your limit of $60.00, and you owe $30.00 already. You set it in Borrow.');
  expect(over.button).toBeNull();
  over.end();
});

// Catches: a second loan for the same bill. Right after the first one what is free in Trading still says what it said before.
it('offers the next one only once Trading was read after the last, and none while open trades hold everything there', async () => {
  for (const readAt of [9, 10]) {
    const page = await draw({ readAt });
    expect(page.text).toBe('Checking Trading…');
    expect(page.button).toBeNull();
    page.end();
  }
  const held = await draw({ trades: 1 });
  expect(held.text).toBe('No loan for this bill: your open trades hold all that is in Trading.');
  held.end();
  const some = await draw({ trades: 1, lacks: { leaves: '31', fee: '1', has: '5' } });
  expect(some.text).toContain('You borrow$26.00');
  some.end();
});

it('says so when nobody answered the loan before, so that no second one is taken for it', async () => {
  const page = await draw({ open: { does: 'borrow', amount: '31' } });
  expect(page.text).toContain('Last request unconfirmed ($31). Press again and we check it first. It is never sent twice.');
  page.end();
});

it('is off until they say how much, and off again with one press', async () => {
  const host = document.body.appendChild(document.createElement('div')),
    root = createRoot(host),
    set = vi.fn(() => true),
    show = (most: Dec | null) =>
      act(async () =>
        root.render(<ToPay engine={partial<BorrowPart>({ toPay: { most: still({ is: 'known', at: 0, value: most }), set } })} />),
      ),
    press = (words: string) => act(async () => [...host.querySelectorAll('button')].find((one) => one.textContent === words)!.click());
  await show(null);
  expect(host.textContent).toContain('Off. Turn it on');
  expect([...host.querySelectorAll('button')].map((one) => [one.textContent, one.disabled])).toEqual([['Turn on', true]]);
  const input = host.querySelector('input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '1,200');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await press('Turn on');
  await show('1200');
  expect(host.textContent).toContain('On, up to $1,200.00 owed in total.');
  await press('Turn off');
  expect(set.mock.calls).toEqual([['1200'], [null]]);
  act(() => root.unmount());
});

// Catches: "22,50" with the comma of half the world, taken for $2,250: a debt a hundred times the one that was meant.
it('reads a comma before the cents as one, and a comma between thousands as that', async () => {
  const host = document.body.appendChild(document.createElement('div')),
    root = createRoot(host),
    rich = { ...now, coins: [{ ...now.coins[0]!, free: '10', room: '120000' }] },
    type = (typed: string) =>
      act(async () => {
        const input = host.querySelector('input')!;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, typed);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
  await act(async () => root.render(<Lend is={partial<Borrow>({ busy: null })} engine={partial<BorrowPart>({})} now={rich} />));
  for (const [typed, button] of [
    ['22,50', 'Hold to borrow $22.50'],
    ['1,200', 'Hold to borrow $1,200'],
    ['1.200,50', 'Hold to borrow $1,200.50'],
    ['1000', 'Hold to borrow $1,000'],
    ['1.200', 'Hold to borrow'],
    ['12,34,5', 'Hold to borrow'],
  ]) {
    await type(typed!);
    // The words stand in the button twice, once for its light.
    expect([...host.querySelectorAll('button')].at(-1)!.textContent, typed).toBe(button! + button!);
  }
  const set = vi.fn(() => true);
  await act(async () =>
    root.render(<ToPay engine={partial<BorrowPart>({ toPay: { most: still({ is: 'known', at: 0, value: null }), set } })} />),
  );
  await type('12,50');
  await act(async () => host.querySelector('button')!.click());
  expect(set).toHaveBeenCalledWith('12.50');
  act(() => root.unmount());
});

// Catches: a loan taken by one click, or by Enter in the field where the sum is typed.
it('takes a hold in the Borrow room too, and Enter in the field borrows nothing', async () => {
  const host = document.body.appendChild(document.createElement('div')),
    root = createRoot(host),
    press = vi.fn<Borrow['press']>().mockResolvedValue(true),
    borrow = vi.fn<BorrowPart['borrow']>().mockResolvedValue(null);
  await act(async () =>
    root.render(<Lend is={partial<Borrow>({ busy: null, press })} engine={partial<BorrowPart>({ borrow })} now={now} />),
  );
  const input = host.querySelector('input')!,
    button = () => [...host.querySelectorAll('button')].at(-1)!;
  // Whoever opens the room types first.
  expect(document.activeElement).not.toBe(button());
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '50');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(button().textContent).toContain('Hold to borrow $50');
  await act(async () => {
    host.querySelector('form')!.requestSubmit();
    button().click();
  });
  expect(press).not.toHaveBeenCalled();
  await hold(button(), 900);
  expect(press).toHaveBeenCalledTimes(1);
  await press.mock.calls[0]![1]();
  expect(borrow).toHaveBeenCalledWith({ amount: '50', coin: 'BTC', behind: expect.any(String), changes: 3 });
  act(() => root.unmount());
});

// Catches: a loan their wallet is asked to sign with no way back from it in the room, and one that only a no in that wallet ends offering one (#23792).
it('takes the question back from the wallet beside the loan, and only while that ends it', async () => {
  const leaveAsked = vi.fn(),
    room = async (asking: PayAsking) => {
      const host = document.body.appendChild(document.createElement('div')),
        root = createRoot(host),
        plug = partial<Plug>({
          pay: partial<NonNullable<Plug['pay']>>({ leaveAsked, asking: still({ is: 'known', at: 1, value: asking }) }),
        });
      await act(async () =>
        root.render(
          <HouseIs.Provider value={partial<ComponentProps<typeof HouseIs.Provider>['value']>({ plug })}>
            <Lend is={partial<Borrow>({ busy: 'borrow' })} engine={partial<BorrowPart>({})} now={now} />
          </HouseIs.Provider>,
        ),
      );
      const back = [...host.querySelectorAll('button')].find((one) => one.textContent === 'Cancel');
      await act(async () => back?.click());
      act(() => root.unmount());
      return back !== undefined;
    };
  expect(await room({ name: 'MetaMask', older: false })).toBe(true);
  expect(leaveAsked).toHaveBeenCalledTimes(1);
  expect(await room({ name: 'MetaMask', older: false, left: true })).toBe(false);
  expect(await room({ name: 'MetaMask', older: false, stays: true })).toBe(false);
});
