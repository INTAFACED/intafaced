// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { NOT_YET } from '../../../base/known';
import type { Account, Draft, Known, Live, Market, Order, Plug, Position, Preview, Quote, Who } from '../../../plug';
import { SEEN } from '../../columns/meant';
import { type DeskEventState, Engine, Shell } from '../core';
import { TicketLink } from '../Link';
import { Ticket } from './Ticket';
import { ticket as LinkedTicket } from './Views';

// What stands beside the order: none of it is a figure of the order.
vi.mock('./Levels', () => ({ AtLevels: () => null, Profile: () => null }));
vi.mock('./DepthCost', () => ({ DepthCost: () => null }));
vi.mock('./PriceStudy', () => ({ StopHistory: () => null }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
/** The part of it that the ticket reads, each field checked. */
const partial = <T,>(some: Partial<T>): T => some as T;
const live = <T,>(value: T): Live<T> => {
  const known: Known<T> = { is: 'known', value, at: 0 };
  return { read: () => known, watch: () => () => {} };
};
const market: Market = {
  id: 'X-PERP',
  base: 'X',
  quote: 'USDC',
  name: null,
  kind: 'perp',
  group: 'crypto',
  open: true,
  closed: null,
  maxLeverage: 40,
  sizeStep: '0.01',
  priceStep: () => '0.01',
  minValue: '10',
};
const quote = partial<Quote>({ mark: '100', last: '100', bid: '99.95', ask: '100.05' });
const account = partial<Account>({ equity: '1234.79', free: '1000', marginUsed: '0' });
/** What `judgeOpen` answers to 500.55 USDC at three times (`live/orders/most.test.ts`), with a stop. */
const answer: Preview = {
  problems: [],
  effect: 'opens',
  size: '4.97',
  value: '497.2485',
  margin: '166.577833333333333335',
  price: '100.05',
  slippage: null,
  worst: '100.55',
  fee: '0.274853425',
  inAndOut: { total: '1.4349', spread: '0.497', slippage: '0.39', fees: '0.5479' },
  liquidation: { before: null, after: null },
  ifStop: '-12.7451',
  ifTarget: null,
  before: { equity: '1234.79', free: '1000', marginUsed: '0' },
  after: { equity: '1234.515146575', free: '833.147313241666666665', marginUsed: '166.577833333333333335' },
};
/** What a test's own answer says differently. */
let says: Partial<Preview> = {};
/** The drafts that the exchange doesn't take. */
let refuses: (draft: Draft) => boolean = () => false;
/** How many tickets stand beside each other. */
let copies = 1;
const asked: Draft[] = [];
const review = vi.fn();
let root: Root;
beforeEach(() => {
  asked.length = 0;
  says = {};
  refuses = () => false;
  copies = 1;
  review.mockClear();
  localStorage.clear();
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
});
afterEach(() => act(async () => root.unmount()));

// Catches: the desk rules out the name in an address before prices arrive (#17481).
test('a linked ticket waits for quotes before calling the market unavailable', () => {
  const markets = live([market]);
  const read = (quotes: Plug['quotes']) => {
    act(() =>
      root.render(
        <Engine.Provider value={partial<Plug>({ markets, quotes })}>
          <LinkedTicket id="ticket" market="bitcoin" show={vi.fn()} w={300} h={500} chosen={{}} choose={vi.fn()} />
        </Engine.Provider>,
      ),
    );
    return document.getElementById('root')!.textContent;
  };
  const pending = read(NOT_YET);
  expect(pending).toMatch(/^Loading/);
  expect(pending).not.toContain('Market unavailable');
  expect(read(live({ [market.id]: quote }))).toBe('Market unavailable');
});

async function showTicket(positions: Position[] = [], orders: Order[] = [], next?: Who['next'], previewChanges?: Live<number>) {
  const plug = partial<Plug>({
    mode: 'test',
    who: live({ as: 'person', name: 'TEST', blocked: next ? 'Permission needed' : null, ...(next ? { next } : {}) }),
    markets: live([market]),
    quote: () => quotes,
    account: live(account),
    positions: live(positions),
    orders: live(orders),
    fills: live([]),
    holds: live([]),
    ...(previewChanges ? { previewChanges } : {}),
    preview: (draft: Draft) => {
      asked.push(draft);
      return refuses(draft)
        ? { ...answer, problems: [{ field: 'price', weight: 'stops', words: 'Not taken here' }] }
        : { ...answer, ...says };
    },
  });
  const quotes = live(quote);
  const shell = { market: 'X-PERP', limit: null, accepted: null, instruction: null, review, popup: () => {} };
  const render = (events: Partial<DeskEventState> = {}) =>
    act(async () =>
      root.render(
        <Engine.Provider value={plug}>
          <Shell.Provider value={{ ...shell, ...events } as never}>
            <TicketLink>
              {Array.from({ length: copies }, (_, i) => (
                <Ticket key={i} m={market} />
              ))}
            </TicketLink>
          </Shell.Provider>
        </Engine.Provider>,
      ),
    );
  await render();
  return render;
}

const box = () => document.querySelector<HTMLInputElement>('[data-label="Size"] input,[data-label="Risk $"] input')!;
const press = (words: string) =>
  act(async () => [...document.querySelectorAll('button')].find((one) => one.textContent === words)!.click());
const sizeIn = () => document.querySelector<HTMLButtonElement>('button[aria-label="Size in"]')!;
const units = () => [...document.querySelectorAll<HTMLElement>('[data-unit-menu] [role=option]')];
const unitNamed = (words: string) => units().find((one) => one.textContent === words)!;
const pointer = (type: string, on: Element, button = 0) =>
  act(async () => void on.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, isPrimary: true, button })));
/** One press: down on the unit that stands, over to another one, and up there. Nothing is clicked. */
async function slideTo(words: string) {
  await pointer('pointerdown', sizeIn());
  await pointer('pointermove', unitNamed(words));
  expect(unitNamed(words).className).toBe('active');
  await pointer('pointerup', unitNamed(words));
}
const nextFrame = () => act(() => new Promise<void>((done) => void requestAnimationFrame(() => done())));
const send = () => act(async () => document.querySelector('form')!.requestSubmit());
const typeIntoFocus = (value: string) =>
  act(async () => {
    const field = document.activeElement!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });

// Catches: the last permission arrives on a quiet market and the ticket waits for another tick to enable Review.
test('a preview update rechecks the ticket without a price change and never grants permission by itself', async () => {
  let snapshot = live(0).read();
  const watchers = new Set<() => void>();
  const update = (n: number) =>
    act(async () => {
      snapshot = live(n).read();
      for (const tell of watchers) tell();
    });
  says = { problems: [{ field: 'account', weight: 'stops', words: 'Checking permission' }] };
  await showTicket([], [], undefined, {
    read: () => snapshot,
    watch(tell) {
      watchers.add(tell);
      return () => void watchers.delete(tell);
    },
  });
  const action = () => document.querySelector<HTMLButtonElement>('.orderAction button[type=submit]')!;
  expect(action().disabled).toBe(true);
  await update(1);
  expect(action().disabled).toBe(true);
  await send();
  expect(review).not.toHaveBeenCalled();
  says = {};
  await update(2);
  expect(action().disabled).toBe(false);
  expect(watchers.size).toBe(0);
  expect(review).not.toHaveBeenCalled();
  await act(async () => action().click());
  expect(review).toHaveBeenCalledTimes(1);
});

// Catches: showing resting orders on focus pushes Allow trading away between pointer down and click. A bare click skips focus.
test('a first press on Allow trading stays put and reveals the waiting size without reviewing an order', async () => {
  const start = vi.fn(async () => {});
  await showTicket(
    [],
    [
      {
        id: 'one',
        market: market.id,
        side: 'buy',
        kind: 'limit',
        size: '3',
        filled: '1',
        price: '90',
        trigger: null,
        closesOnly: false,
        at: 1,
      },
    ],
    { words: 'Allow trading', start },
  );
  const button = document.querySelector<HTMLButtonElement>('.orderAction .cta')!;
  expect(button.textContent).toBe('Allow trading');
  await act(async () => {
    button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    // happy-dom treats .focus() as keyboard focus (:focus-visible). Send the pointer focus event separately.
    button.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
  });
  expect(document.querySelector('.exposure')).toBeNull();
  expect(start).not.toHaveBeenCalled();
  await act(async () => button.click());
  expect(start).toHaveBeenCalledTimes(1);
  expect(review).not.toHaveBeenCalled();
  expect(document.querySelector('.exposure')?.textContent).toContain('2 X already waiting');
});

// Catches: an old Review target or the Enter still held on it starting a new permission (#17918).
// The ticket swaps a form submitter for a regular button. Neither a pointerdown on the new button nor a bare click tests both paths.
test('the desk needs a new press for each permission that replaces Review', async () => {
  const current = () => document.querySelector<HTMLButtonElement>('.orderAction .cta')!,
    allow = vi.fn(async () => {}),
    fee = vi.fn(async () => {}),
    enter = (button: HTMLButtonElement, repeat: boolean) =>
      act(() => {
        const key = new KeyboardEvent('keydown', { key: 'Enter', repeat, bubbles: true, cancelable: true });
        if (button.dispatchEvent(key)) button.click();
      });
  await showTicket();
  await act(async () => box().focus());
  await typeIntoFocus('100');
  const original = current();
  expect(original.disabled).toBe(false);
  act(() => original.focus());
  expect(document.activeElement).toBe(original);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    await showTicket([], [], { words: 'Allow trading', start: allow });
    act(() => void vi.advanceTimersByTime(SEEN));
    const first = current();
    expect(document.activeElement).toBe(first);
    act(() => original.click());
    enter(first, true);
    expect(allow).not.toHaveBeenCalled();
    enter(first, false);
    expect(allow).toHaveBeenCalledOnce();

    await showTicket([], [], { words: 'Agree to the fee', start: fee });
    act(() => void vi.advanceTimersByTime(SEEN));
    act(() => first.click());
    expect(fee).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(current());
    enter(current(), false);
    expect(fee).toHaveBeenCalledOnce();
    expect(review).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

// Catches: typing 30 triggers the 30% shortcut when Size is selected but the button still has focus (#5686).
test.each([
  ['a book price', { limit: { market: market.id, price: '99.95' } }],
  ['Focus size', { instruction: { market: market.id, action: 'Focus size' } }],
] as const)('%s moves focus to Size and selects its whole value', async (_, events) => {
  const render = await showTicket();
  const button = document.body.appendChild(document.createElement('button'));
  button.focus();
  expect(document.activeElement).toBe(button);
  await render(events);
  const size = box();
  expect(document.activeElement).toBe(size);
  expect(size.value).not.toBe('');
  expect([size.selectionStart, size.selectionEnd]).toEqual([0, size.value.length]);
});

// Catches: a unit change taking the next price keystrokes back into Size (#17985). Both fields accept decimal text.
test('switching size units leaves the next edit in Limit price, even before the next frame', async () => {
  await showTicket();
  await press('limit');
  const limit = document.querySelector<HTMLInputElement>('[data-label="Limit price"] input')!;
  vi.useFakeTimers({ toFake: ['requestAnimationFrame'] });
  try {
    await slideTo('X');
    expect(box().value).toBe('');
    await act(async () => box().focus());
    await typeIntoFocus('0.25');
    await act(async () => limit.focus());
    await act(async () => {
      vi.advanceTimersToNextFrame();
    });
    await typeIntoFocus('99');
    await send();
    expect(review.mock.lastCall?.[0]).toMatchObject({ kind: 'limit', price: '99', size: { in: 'base', amount: '0.25' } });
  } finally {
    vi.useRealTimers();
  }
});

// Catches: a comma that is taken for nothing, so that "0,5" goes out as 05, ten times the order that was typed.
test('a comma is read as it was meant, and what can’t be read is no size', async () => {
  await showTicket();
  const type = async (value: string) => {
    await act(async () => box().focus());
    await typeIntoFocus(value);
    expect(box().value).toBe(value);
    review.mockClear();
    await send();
    return review.mock.lastCall?.[0].size.amount as string | undefined;
  };
  expect(await type('500,5')).toBe('500.5');
  expect(await type('0,5')).toBe('0.5');
  expect(await type('1,000')).toBe('1000');
  expect(await type('1,234.5')).toBe('1234.5');
  expect(await type('=1,000/4')).toBe('250');
  expect(await type('12.')).toBe('12');
  expect(await type('1,5,5')).toBeUndefined();
});

// Catches: an amount of the ticket that is rounded the wrong way on its way to the screen or from it (#17294). To a type each figure is
// only text, and the tests of the engine end before the ticket draws it.
test('the ticket shows the size, value, fee and total of the order to the cent', async () => {
  await showTicket();
  const shown = document.querySelector('.estimate')!.textContent;
  expect(shown).toContain('4.97 X');
  expect(shown).toContain('$497.25');
  // What something costs is rounded up, as in the review after it and on the Mac and the phone. The whole figure stands under it.
  expect(shown).toContain('$166.58 + $0.28');
  expect(document.querySelector('.estimate data')!.getAttribute('value')).toBe('0.274853425');
  expect(shown).toContain('Est. round trip$1.43');
  expect(shown).toContain('Available after$833.15');
  expect(shown).toContain('−$12.75');
});

// Catches: an add looks like it shows the cost from now (#18150). Both estimates are decimals and engine tests never see the labels.
test('adding to a position labels both whole-position estimates from entry', async () => {
  const held = partial<Position>({
    market: market.id,
    side: 'long',
    size: '1',
    entry: '102',
    mark: '100',
    stop: { orderId: 'stop', trigger: '98', result: '-4.10', open: '-4', ahead: '-2.05' },
    target: { orderId: 'target', trigger: '104', result: '1.90', open: '2', ahead: '3.95' },
  });
  says = {
    effect: 'adds',
    stops: { covers: '5.97', of: '5.97' },
    ifStop: '-16.85',
    ifTarget: '18.50',
    ownIfStop: '-12.75',
    ownIfTarget: '16.60',
  };
  await showTicket([held]);
  const shown = document.querySelector('.wholeRisk')!.textContent;
  expect(shown).toContain('Whole position');
  expect(shown).toContain('At stop from entry−$16.85');
  expect(shown).toContain('At target from entry+$18.50');
});

// Catches: "−$2,597 if it only fills at 52,326" where the exchange closes the trade by force: the stop never fills there.
test.each([
  [{ price: '90', makes: '-55.471' }, '−$55.48 if it only fills at 90.00'],
  [{ price: '91.2', makes: '-166.577', forced: true }, '−$166.58 at worst, closed by the exchange near 91.20'],
  [{ price: '91.2', makes: null, forced: true }, 'At worst, closed by the exchange near 91.20'],
] as const)('says how far the stop reaches: %j', async (stopReach, words) => {
  await showTicket();
  says = { stopReach };
  await act(async () => box().focus());
  await typeIntoFocus('500');
  const lines = [...document.querySelectorAll('.resultScale small')].map((one) => one.textContent);
  expect(lines).toEqual([words]);
});

test('the ticket asks for exactly what was typed, and Max and a risk are never rounded up', async () => {
  await showTicket();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box(), '500.557');
    box().dispatchEvent(new Event('input', { bubbles: true }));
  });
  await send();
  expect(review.mock.lastCall![0].size).toEqual({ in: 'quote', amount: '500.557' });
  await press('Max');
  expect(asked.some((one) => one.do === 'open' && one.size.in === 'free' && one.size.amount === '1')).toBe(true);
  // Of 497.2485
  expect(box().value).toBe('497.24');
  await slideTo('Risk');
  // 12.3479
  await press('1%');
  expect(box().value).toBe('12.34');
});

const priceField = (name: 'Stop price' | 'Target price') => document.querySelector<HTMLInputElement>(`[data-label="${name}"] input`)!;
const distances = () => [...document.querySelectorAll('.exitChips button')].map((one) => one.textContent);
const tick = (words: string) => [...document.querySelectorAll('label')].find((one) => one.textContent === words)?.querySelector('input');

// Catches: a distance on the wrong side of the price, so that a stop closes the trade at once, and chips that stay in the way (#5686).
test.each([
  ['Buy / Long', { stop: ['−1%', '−2%', '−3%', '−5%'], target: ['+1%', '+2%', '+3%', '+5%'], at: { stop: '97', target: '103' } }],
  ['Sell / Short', { stop: ['+1%', '+2%', '+3%', '+5%'], target: ['−1%', '−2%', '−3%', '−5%'], at: { stop: '103', target: '97' } }],
] as const)('%s: the distances stand under a stop or a target only while it has the focus', async (side, want) => {
  await showTicket();
  await press(side);
  expect(distances()).toEqual([]);
  // One press: the target is on, and its distances are there to be pressed.
  await press('+ Target');
  await nextFrame();
  expect(document.activeElement).toBe(priceField('Target price'));
  expect(distances()).toEqual(want.target);
  await act(async () => priceField('Stop price').focus());
  expect(distances()).toEqual(want.stop);
  await press(want.stop[2]);
  expect(priceField('Stop price').value).toBe(want.at.stop);
  expect(document.activeElement).toBe(priceField('Stop price'));
  await act(async () => priceField('Target price').focus());
  expect(distances()).toEqual(want.target);
  const chip = document.querySelector('.exitChips button')!;
  // The browser moves the focus on the way down, unless the chip says no.
  expect(chip.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))).toBe(false);
  await press(want.target[2]);
  expect(priceField('Target price').value).toBe(want.at.target);
  await act(async () => box().focus());
  expect(distances()).toEqual([]);
  await send();
  expect(review.mock.lastCall?.[0]).toMatchObject({ stop: want.at.stop, target: want.at.target });
  // Taking the target off leads nowhere.
  await press('− Target');
  await nextFrame();
  expect(document.activeElement).toBe(box());
  expect(distances()).toEqual([]);
});

// Catches: distances of the stop that lie over the target, so that a press on the target moves the stop.
test('the distances of the stop stand under both fields, and say whose they are', async () => {
  await showTicket();
  await press('+ Target');
  await nextFrame();
  const chips = () => document.querySelector('.exitChips')!;
  expect(chips().querySelector('small')!.textContent).toBe('Target');
  await act(async () => priceField('Stop price').focus());
  expect(chips().querySelector('small')!.textContent).toBe('Stop');
  expect(distances()).toEqual(['−1%', '−2%', '−3%', '−5%']);
  expect(priceField('Target price').compareDocumentPosition(chips()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(chips().previousElementSibling).toBe(priceField('Target price').closest('.exitFields > div'));
  const stood = priceField('Stop price').value;
  await pointer('pointerdown', priceField('Target price'));
  await act(async () => priceField('Target price').focus());
  await pointer('pointerup', priceField('Target price'));
  await act(async () => priceField('Target price').click());
  expect(document.activeElement).toBe(priceField('Target price'));
  expect(chips().querySelector('small')!.textContent).toBe('Target');
  expect(priceField('Stop price').value).toBe(stood);
  // With the target gone they stand under the stop, and none are left of a field that went.
  await press('− Target');
  expect(distances()).toEqual([]);
  await act(async () => priceField('Stop price').focus());
  expect(chips().previousElementSibling).toBe(priceField('Stop price').closest('.exitFields > div'));
});

// Catches: + Target in one ticket that puts the cursor in another, where the next key changes an order nobody looks at.
test('+ Target goes to the target of its own ticket', async () => {
  copies = 2;
  await showTicket();
  const tickets = [...document.querySelectorAll('.ticket')],
    target = (i: number) => tickets[i]!.querySelector<HTMLInputElement>('[data-label="Target price"] input')!,
    add = (i: number) =>
      act(async () => [...tickets[i]!.querySelectorAll('button')].find((one) => one.textContent === '+ Target')!.click());
  await add(0);
  await nextFrame();
  expect(document.activeElement).toBe(target(0));
  const first = target(0).value;
  await add(1);
  await nextFrame();
  expect(document.activeElement).toBe(target(1));
  expect([target(1).selectionStart, target(1).selectionEnd]).toEqual([0, target(1).value.length]);
  await typeIntoFocus('150');
  expect(target(1).value).toBe('150');
  expect(target(0).value).toBe(first);
});

// Catches: distances counted from the market where the order opens at another price.
test('the distances count from the limit, and from the trigger where there is one', async () => {
  await showTicket();
  await press('limit');
  await act(async () => document.querySelector<HTMLInputElement>('[data-label="Limit price"] input')!.focus());
  await typeIntoFocus('80');
  await act(async () => priceField('Stop price').focus());
  await press('−5%');
  expect(priceField('Stop price').value).toBe('76');
  await press('Trigger');
  // A trigger that isn't filled in is no price to count from.
  await act(async () => priceField('Stop price').focus());
  expect(distances()).toEqual([]);
  await act(async () => document.querySelector<HTMLInputElement>('[data-label="Trigger price"] input')!.focus());
  await typeIntoFocus('200');
  await act(async () => priceField('Stop price').focus());
  await press('−5%');
  expect(priceField('Stop price').value).toBe('190');
});

// Catches: an order that was meant to wait and takes the market's price (#5686).
test('Post only stands beside Stop and Target on a limit order, and is what goes out', async () => {
  await showTicket();
  expect(tick('Post only')).toBeUndefined();
  await press('limit');
  const post = tick('Post only')!;
  expect(post.closest('.toggles')).toBe(tick('Stop')!.closest('.toggles'));
  expect(post.checked).toBe(false);
  await send();
  expect(review.mock.lastCall?.[0]).toMatchObject({ kind: 'limit', lasts: 'rests' });
  await act(async () => post.click());
  expect(tick('Post only')!.checked).toBe(true);
  await send();
  expect(review.mock.lastCall?.[0]).toMatchObject({ kind: 'limit', lasts: 'maker only' });
  await press('Trigger');
  expect(tick('Post only')).toBeUndefined();
});

// Catches: two controls that say the same, or a way to fill that can no longer be reached.
test.each([
  ['nothing but resting', false],
  ['a fill at once too', true],
] as const)('where the exchange takes %s, the list of ways to fill is there: %s', async (_, once) => {
  refuses = (draft) => draft.do === 'open' && !!draft.lasts && draft.lasts !== 'rests' && draft.lasts !== 'maker only' && !once;
  await showTicket();
  await press('limit');
  expect(tick('Post only')).toBeTruthy();
  expect([...document.querySelectorAll('.expires small')].map((one) => one.textContent)).toEqual(once ? ['Fill'] : []);
});

// Catches: a unit that needs a second press, or a risk without a stop to count it by (#5686).
test('one press changes the unit: down, over to Risk, up', async () => {
  await showTicket();
  await act(async () => tick('Stop')!.click());
  expect(tick('Stop')!.checked).toBe(false);
  expect(units()).toEqual([]);
  await slideTo('Risk');
  expect(units()).toEqual([]);
  expect(sizeIn().textContent).toBe('Risk');
  expect(tick('Stop')!.checked).toBe(true);
  expect(document.activeElement).toBe(document.querySelector('[data-label="Risk $"] input'));
  expect(box().value).toBe('');
});

test('a click leaves the units open for a second click, and a press elsewhere puts them away', async () => {
  await showTicket();
  await pointer('pointerdown', sizeIn());
  await pointer('pointerup', sizeIn());
  expect(units().map((one) => one.textContent)).toEqual(['USDC', 'X', '% free', 'Risk']);
  expect(sizeIn().getAttribute('aria-expanded')).toBe('true');
  await pointer('pointerdown', document.body);
  expect(units()).toEqual([]);
  await pointer('pointerdown', sizeIn());
  await pointer('pointerup', sizeIn());
  await pointer('pointerdown', unitNamed('X'));
  await pointer('pointerup', unitNamed('X'));
  // Catches: a list that goes before the click, which then lands on Max under it. It answers the click itself.
  expect(units()).toHaveLength(4);
  expect(sizeIn().textContent).toBe('USDC');
  await act(async () => unitNamed('X').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })));
  expect(sizeIn().textContent).toBe('X');
  expect(sizeIn().getAttribute('aria-expanded')).toBe('false');
});

// Catches: a right click that changes the unit and empties the amount.
test('only the main button opens the units or chooses one', async () => {
  await showTicket();
  await act(async () => box().focus());
  await typeIntoFocus('321');
  await pointer('pointerdown', sizeIn(), 2);
  await pointer('pointerup', sizeIn(), 2);
  expect(units()).toEqual([]);
  await pointer('pointerdown', sizeIn());
  await pointer('pointerup', unitNamed('X'), 2);
  await pointer('pointerup', sizeIn());
  await pointer('pointerdown', unitNamed('X'), 2);
  await pointer('pointerup', unitNamed('X'), 2);
  expect(units()).toHaveLength(4);
  expect(sizeIn().textContent).toBe('USDC');
  expect(box().value).toBe('321');
});

test('letting go beside the units, or on the one that stands, keeps the amount', async () => {
  await showTicket();
  await act(async () => box().focus());
  await typeIntoFocus('321');
  await pointer('pointerdown', sizeIn());
  await pointer('pointerup', document.body);
  expect(units()).toEqual([]);
  await slideTo('USDC');
  expect(box().value).toBe('321');
  expect(document.activeElement).toBe(box());
});

// Catches: the units out of reach without a pointer, and Enter on one of them opening the review too.
test('the arrows and Enter change the unit, and Escape leaves it', async () => {
  await showTicket();
  const heard = vi.fn();
  window.addEventListener('keydown', heard);
  const key = (name: string) =>
    act(async () => {
      const sent = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true });
      expect(document.activeElement!.dispatchEvent(sent)).toBe(false);
    });
  const lit = () => document.getElementById(sizeIn().getAttribute('aria-activedescendant')!)?.textContent;
  await act(async () => sizeIn().focus());
  await key('ArrowDown');
  expect(lit()).toBe('USDC');
  await key('ArrowUp');
  expect(lit()).toBe('USDC');
  await key('Escape');
  expect(units()).toEqual([]);
  expect(sizeIn().textContent).toBe('USDC');
  await key(' ');
  for (let i = 0; i < 4; i++) await key('ArrowDown');
  expect(lit()).toBe('Risk');
  await key('Enter');
  expect(sizeIn().textContent).toBe('Risk');
  expect(document.activeElement).toBe(document.querySelector('[data-label="Risk $"] input'));
  expect(review).not.toHaveBeenCalled();
  expect(heard).not.toHaveBeenCalled();
  window.removeEventListener('keydown', heard);
});
