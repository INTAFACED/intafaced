// @vitest-environment happy-dom
/** An idea that ended by itself, on Home and in its list, and one that trades, on the page of its coin (#21003). TEST figures. */
import '../desk/no-owner-stacks.testkit.ts';
import { act, type JSX } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { alsoOf } from '../../base/also.ts';
import { aloneAsked } from '../../base/alone-of.ts';
import { still } from '../../base/known.ts';
import type { Visit } from '../../base/house.ts';
import { cell } from '../../live/cell.ts';
import type { Known, Live, Plug, Quote } from '../../plug.ts';
import type { AlonePart, AloneRun } from '../../plug/alone.ts';
import type { Also } from '../../plug/also.ts';
import type { Asset } from '../../plug/markets.ts';
import { Pane as GlassPane } from '../glass/pool.tsx';
import { Title as GlassTitle } from '../glass/parts.tsx';
import { Own } from '../glass/stage-own.tsx';
import { Title as PhoneTitle } from '../phone/home.tsx';
import { Pane as PhonePane } from '../phone/pool.tsx';
import { Yours } from './coin.tsx';
import { EndedIdeas } from './ended-idea.tsx';
import { HouseIs, type House } from './kit.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T,
  is = <T,>(value: T): Known<T> => ({ is: 'known', value, at: 1 }),
  live = <T,>(value: T): Live<T> => still(is(value));
const WHY = 'What you let it lose in one day is used up.';
const run = (some: Partial<AloneRun> = {}): AloneRun =>
  partial<AloneRun>({
    id: 'r1',
    name: 'Buy the dip',
    coin: 'BTC',
    state: 'over',
    closing: false,
    leaving: false,
    holds: [],
    limits: { open: '500', times: '1', day: '10', total: '20' },
    made: null,
    worth: '998.129',
    needsThem: false,
    unread: false,
    permission: null,
    ends: null,
    began: 1,
    ended: Date.now(),
    why: WHY,
    byItself: true,
    ...some,
  });

let root: Root, box: HTMLElement, went: Visit[], pressed: string[];
beforeEach(() => {
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
  went = [];
  pressed = [];
});
afterEach(async () => {
  await act(async () => root.unmount());
  box.remove();
});
/** What this browser keeps, and an engine that empties the account as the exchange does. */
function theirs(runs: Known<readonly AloneRun[]>, answer: Awaited<ReturnType<AlonePart['bringBack']>> = { ok: true, amount: '998.129' }) {
  const also = cell<Also>(is(alsoOf({ runs }))),
    names = cell<readonly string[]>(is<readonly string[]>([])),
    settled = () => {
      const now = names.read();
      return 'value' in now ? now.value : [];
    },
    plug = partial<Plug>({
      also,
      alone: partial<AlonePart>({
        settled: { read: names.read, watch: names.watch, add: (name) => names.set(is([...settled(), name])) },
        bringBack: async (id, closes) => {
          pressed.push(`${id}${closes ? ' and close' : ''}`);
          return answer;
        },
      }),
    });
  return { plug, settled, now: (next: Known<readonly AloneRun[]>) => act(async () => also.set(is(alsoOf({ runs: next })))) };
}
const show = (plug: Plug, what: JSX.Element): Promise<void> =>
  act(async () =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug, open: () => undefined, leave: (to) => void went.push(to) })}>
        {what}
      </HouseIs.Provider>,
    ),
  );
const buttons = (): string[] => [...box.querySelectorAll('button')].map((one) => one.textContent ?? '');
const press = (words: string): Promise<void> =>
  act(async () => [...box.querySelectorAll('button')].find((one) => one.textContent === words)!.click());

const PRODUCTS = [
  ['the computer', <EndedIdeas key="g" Pane={GlassPane} Title={GlassTitle} />],
  ['the phone', <EndedIdeas key="p" Pane={PhonePane} Title={PhoneTitle} />],
] as const;
// Catches: Home silent about an idea that ended at its limit, and about the $998 that waits in its account (#21003).
it.each(PRODUCTS)('names an idea that ended by itself and brings its money back in one press, on %s', async (_, card) => {
  const one = theirs(is([run()]));
  await show(one.plug, card);
  for (const words of ['An idea ended by itself', '“Buy the dip” on BTC', WHY, '$998.12 waits in its account.'])
    expect(box.textContent).toContain(words);
  await press('Bring its $998.12 back');
  expect(pressed).toEqual(['r1']);
  // The list is still of a moment before, and no second press may stand there.
  // The button promised no cent that might not be there. What came is a fact, and is written as Home writes it.
  expect(box.textContent).toContain('$998.13 is back with the rest of your money.');
  expect(buttons()).toEqual(['OK']);
  await one.now(is([run({ worth: '0' })]));
  await press('OK');
  expect(box.textContent).toBe('');
  // On a day when that account can't be read, nobody is told that money may lie there.
  await one.now(is([run({ worth: null, unread: true })]));
  expect(box.textContent).toBe('');
});
it('stays after a wallet that said no, says why, and goes for good once it is put away', async () => {
  const one = theirs(is([run()]), { ok: false, words: 'Your wallet didn’t sign, so its money stays where it is.' });
  await show(one.plug, PRODUCTS[0][1]);
  await press('Bring its $998.12 back');
  expect(box.querySelector('[role="alert"]')?.textContent).toContain('didn’t sign');
  expect(buttons()).toContain('Bring its $998.12 back');
  await press('Put away');
  expect(box.textContent).toBe('');
  // A trade that only their wallet can close is news, also after that.
  const holds = [{ side: 'long', size: '0.01', coin: 'BTC', stop: null }] as const;
  await one.now(is([run({ needsThem: true, holds })]));
  await press('Close its trade and bring its money back');
  expect(pressed.at(-1)).toBe('r1 and close');
});
it('offers no money before it can come, and says what can’t be read as unread', async () => {
  const one = theirs(is([run({ closing: true, holds: [{ side: 'long', size: '0.01', coin: 'BTC', stop: null }] })]));
  await show(one.plug, PRODUCTS[0][1]);
  expect(box.textContent).toContain('What it held is still being closed.');
  // Nobody can say what it holds, so nothing is said to be closing either (#21042).
  await one.now(is([run({ closing: true, holds: null })]));
  expect(box.textContent).toContain('What it holds can’t be read right now.');
  expect(box.textContent).not.toContain('being closed');
  expect(buttons()).toEqual(['Put away', 'See what it did']);
  await press('See what it did');
  expect(went).toEqual([{ room: 'lab', part: 'r1' }]);
  await one.now(is([run({ worth: null, unread: true })]));
  expect(box.textContent).toContain('How much waits in its account can’t be read right now.');
  expect(buttons()).toContain('Bring its money back');
  await one.now({ is: 'unknown', why: 'No answer.' });
  expect(box.textContent).toContain('Whether one of them ended can’t be read right now.');
});
it('is silent about one they stopped, one that runs, and one whose account a newer one has', async () => {
  const one = theirs(is([run({ byItself: false }), run({ id: 'r2', state: 'running', byItself: false }), run({ id: 'r3', worth: null })]));
  await show(one.plug, PRODUCTS[0][1]);
  expect(box.textContent).toBe('');
});
it('never hides that more of them wait', async () => {
  const one = theirs(is(['a', 'b', 'c', 'd'].map((id) => run({ id }))));
  await show(one.plug, PRODUCTS[0][1]);
  expect(box.textContent).toContain('2 more ideas ended');
  await press('See them');
  expect(aloneAsked.last()).toEqual({ list: true });
});

const btc = partial<Asset>({ id: 'BTC', symbol: 'BTC', name: 'Bitcoin', main: 'BTC-PERP', markets: ['BTC-USDC', 'BTC-PERP'] });
const coinPlug = (also: Known<Also>): Plug => {
  const quote = live(partial<Quote>({}));
  return partial<Plug>({
    who: live({ as: 'person', name: 'TEST', blocked: null } as const) as never,
    holdings: live([]),
    positions: live([]),
    orders: live([]),
    trades: live([]),
    markets: live([]),
    dangers: live([]),
    quote: () => quote,
    daily: partial<NonNullable<Plug['daily']>>({ asset: () => live(btc) as never }),
    also: still(also),
  });
};
// Catches: the page of BTC silent about an idea of theirs that trades BTC right now (#21003).
it.each([
  ['the computer', <Own key="g" id="BTC" />],
  ['the phone', <Yours key="p" a={btc} rows={0} />],
] as const)('says on the page of a coin that an idea trades it, and opens that idea, on %s', async (_, page) => {
  const holds = [{ side: 'long', size: '0.01', coin: 'BTC', stop: null }] as const,
    on = run({ id: 'on', state: 'running', byItself: false, holds });
  await show(
    coinPlug(is(alsoOf({ runs: is([on, run({ id: 'eth', name: 'Other', coin: 'ETH', state: 'running', byItself: false })]) }))),
    page,
  );
  expect(box.textContent).toContain('Your idea trades it');
  expect(box.textContent).toContain('Trades by itself. Holds 0.01 BTC bought');
  expect(box.textContent).not.toContain('Other');
  await act(async () => [...box.querySelectorAll('button')].find((one) => one.textContent?.includes('Buy the dip'))!.click());
  expect(went).toEqual([{ room: 'lab', part: 'on' }]);
  // One that is over and holds nothing is of the past, and silence never stands for "couldn't be read".
  await show(coinPlug(is(alsoOf({ runs: is([run()]) }))), page);
  expect(box.textContent).not.toContain('idea');
  await show(coinPlug(is(alsoOf({ runs: { is: 'unknown', why: '' } }))), page);
  expect(box.textContent).toContain('Whether an idea of yours trades it can’t be read right now.');
});
