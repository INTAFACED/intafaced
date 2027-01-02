// @vitest-environment happy-dom
import './no-owner-stacks.testkit.ts';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cmp } from '../../base/dec';
import { still } from '../../base/known';
import type { Account, Known, Market, Plug, Position, Preview, Who } from '../../plug';
import { Engine, Shell, type Popup } from './core';
import { Ledger } from './parts/Ledger';
import { Edit, EditMargin } from './Review';

vi.mock('./after', () => ({ AfterLine: () => null, HoldingCost: () => null }));
vi.mock('./FirstTrade', () => ({ FirstSteps: () => null }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(some: Partial<T>): T => some as T;
const live = <T,>(value: T) => still<T>({ is: 'known', value, at: 1 });
const market = 'ETH-PERP';
const row: Position = {
  market,
  side: 'long',
  size: '1',
  entry: '2000',
  mark: '2000',
  value: '2000',
  profit: '0',
  share: '0',
  margin: '100',
  leverage: '20',
  marginMode: 'isolated',
  liquidation: '1910',
  room: null,
  stop: null,
  target: null,
  guardsRead: 'known',
  paid: null,
  openedAt: 1,
};
const own = {
  asset: 'USDC',
  most: '80.039',
  keeps: '50',
  before: { margin: '100', free: '80.039' },
  after: { margin: '102', free: '78.039' },
};
const answer = partial<Preview>({ problems: [], ownMargin: own, liquidation: { before: '1910', after: '1908' } });
const preview = vi.fn<Plug['preview']>();
const review = vi.fn();
const send = vi.fn<Plug['send']>();
let root: Root;
beforeEach(() => {
  preview
    .mockReset()
    .mockImplementation((d) =>
      d.do === 'margin' && d.amount === '1' ? { ...answer, liquidation: { before: '1910', after: '1909' } } : answer,
    );
  review.mockClear();
  send.mockClear();
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
});
afterEach(() => act(async () => root.unmount()));

function Desk() {
  const [modal, popup] = useState<Popup | null>(null);
  return (
    <Shell.Provider value={{ market, popup, review } as never}>
      <Ledger type="Positions" />
      {modal && typeof modal === 'object' && 'margin' in modal && <EditMargin r={modal.margin} />}
      {modal && typeof modal === 'object' && 'edit' in modal && <Edit item={modal.edit} {...(modal.stop ? { stop: modal.stop } : {})} />}
    </Shell.Provider>
  );
}
const show = (rows: Position[] = [row], changes: Partial<Plug> = {}) => {
  const plug = partial<Plug>({
    mode: 'test',
    positions: live(rows),
    markets: live([partial<Market>({ id: market, base: 'ETH', kind: 'perp', priceStep: () => '0.01' })]),
    account: live(partial<Account>({ free: '80.039' })),
    who: live<Who>({ as: 'person', name: 'TEST', blocked: null }),
    orders: live([]),
    holds: live([]),
    preview,
    send,
    ...changes,
  });
  return act(async () =>
    root.render(
      <Engine.Provider value={plug}>
        <Desk />
      </Engine.Provider>,
    ),
  );
};
const edit = () => document.querySelector<HTMLButtonElement>('[aria-label="Edit ETH margin"]');
const open = () => act(async () => edit()!.click());
const field = () => document.querySelector<HTMLInputElement>('dialog input')!;
const button = (label: string) => [...document.querySelectorAll('dialog button')].find((b) => b.textContent === label) as HTMLButtonElement;
const press = (label: string) => act(async () => button(label).click());
const type = (value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), value);
    field().dispatchEvent(new Event('input', { bubbles: true }));
  });
const submit = () => act(async () => field().form!.requestSubmit());
const dialog = () => document.querySelector('dialog')!.textContent;
const pairs = () => [...document.querySelectorAll('dialog .pair')].map((pair) => pair.textContent);

// Catches: offering an isolated transfer on a shared balance or someone else's position. Both still have a margin value.
test('cross and view-only positions keep plain margin', async () => {
  const plain = () => {
    const margin = document.querySelector<HTMLTableRowElement>('tr[data-market]')!.cells[7]!;
    expect(margin.textContent).toBe('$100.00');
    expect(margin.querySelector('button')).toBeNull();
  };
  await show([{ ...row, marginMode: 'cross' }]);
  plain();
  await show([row], { mode: 'watching' });
  plain();
});

// Catches: displaying the sample dollar as a real projection, or reviewing that amount instead of the typed one.
test('the pencil previews the typed transfer before the form opens Review', async () => {
  await show();
  expect(edit()!.textContent?.trim()).toBe('$100.00');
  expect(edit()!.querySelector('svg path')!.getAttribute('d')).toBe(
    document.querySelector('[aria-label="Edit ETH exits"] svg path')!.getAttribute('d'),
  );
  await open();
  expect(document.activeElement).toBe(field());
  expect(preview).toHaveBeenCalledWith({ do: 'margin', market, change: 'add', amount: '1' });
  expect(dialog()).toContain('Liquidation1,910.00');
  expect(dialog()).not.toContain('→');
  expect(button('Review margin').disabled).toBe(true);
  await submit();
  await type('2');
  const draft = { do: 'margin', market, change: 'add', amount: '2' };
  expect(preview).toHaveBeenCalledWith(draft);
  expect(dialog()).toContain('Margin$100.00 → $102.00');
  expect(dialog()).toContain('Available$80.03 → $78.03');
  expect(dialog()).toContain('Liquidation1,910.00 → 1,908.00');
  expect(review).not.toHaveBeenCalled();
  await submit();
  expect(review.mock.calls).toEqual([[draft]]);
  expect(send).not.toHaveBeenCalled();
});

// Catches: an Enter swallowed while the figures are worked out, and one remembered for another amount or past a refusal.
test('an Enter before the figures stand opens the review of exactly that amount, once, and a refusal ends it', async () => {
  let snapshot: Known<number> = { is: 'known', value: 1, at: 1 };
  const listeners = new Set<() => void>(),
    says = async (now: Preview) => {
      preview.mockReturnValue(now);
      await act(async () => {
        snapshot = { is: 'known', value: snapshot.is === 'known' ? snapshot.value + 1 : 1, at: 1 };
        listeners.forEach((f) => f());
      });
    },
    enter = () =>
      act(async () => void field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))),
    reading = partial<Preview>({
      problems: [{ field: 'market', weight: 'stops', reading: true, words: 'Checking.' }],
      liquidation: answer.liquidation,
    }),
    refused = { ...answer, problems: [{ field: 'size' as const, weight: 'stops' as const, words: 'Too much.' }] };
  await show([row], { previewChanges: { read: () => snapshot, watch: (f) => (listeners.add(f), () => void listeners.delete(f)) } });
  await open();
  await says(reading);
  await type('2');
  await enter();
  // Another amount than the one that was asked for never opens by itself.
  await type('20');
  await says(answer);
  expect(review).not.toHaveBeenCalled();
  await says(reading);
  await type('3');
  await enter();
  await says(refused);
  await says(answer);
  expect(review).not.toHaveBeenCalled();
  await says(reading);
  await enter();
  await says(answer);
  await says({ ...answer });
  expect(review.mock.calls).toEqual([[{ do: 'margin', market, change: 'add', amount: '3' }]]);
  expect(send).not.toHaveBeenCalled();
});

// Catches: a late exchange refusal leaving the earlier projection actionable through Enter, even with the button disabled.
test('a refusal arriving without a keystroke blocks review and preserves all the exchange messages', async () => {
  let snapshot: Known<number> = { is: 'known', value: 1, at: 1 };
  const listeners = new Set<() => void>();
  await show([row], {
    previewChanges: {
      read: () => snapshot,
      watch(f) {
        listeners.add(f);
        return () => void listeners.delete(f);
      },
    },
  });
  await open();
  await type('2');
  const words = 'You have 1.25 USDC free.';
  preview.mockReturnValue({
    ...answer,
    problems: [
      { field: 'market', weight: 'warns', words: 'Check your stop.' },
      { field: 'size', weight: 'stops', words },
    ],
  });
  await act(async () => {
    snapshot = { is: 'known', value: 2, at: 2 };
    listeners.forEach((f) => f());
  });
  expect(dialog()).toContain(words);
  expect(dialog()).toContain('Check your stop.');
  expect(button('Review margin').disabled).toBe(true);
  await submit();
  expect(review).not.toHaveBeenCalled();
});

// Catches: rounding the displayed limit up or dropping the last digits from the amount Max fills.
test('Max shows whole cents and fills the exact exchange limit', async () => {
  const most = '9643.487751';
  preview.mockReturnValue({ ...answer, ownMargin: { ...own, most } });
  await show();
  await open();
  expect(pairs()).toContain('Max to add$9,643.48');
  expect(button('Max').title).toBe('$9,643.48');
  await press('Max');
  expect(field().value).toBe(most);
  expect(preview).toHaveBeenLastCalledWith({ do: 'margin', market, change: 'add', amount: most });
});

// Catches: Max becoming too large on a tick (#20696). A single preview cannot distinguish Max from typing the same digits.
test.each(['add', 'take'] as const)('Max follows the exact %s limit only while selected', async (change) => {
  let most = own.most;
  preview.mockImplementation((d) => {
    const above = d.do === 'margin' && cmp(d.amount, most) > 0;
    return {
      ...answer,
      ownMargin: { ...own, most, after: above ? null : own.after },
      problems: above ? [{ field: 'size', weight: 'stops', words: 'Too much' }] : [],
    };
  });
  await show();
  await open();
  if (change === 'take') await press('Remove');
  await press('Max');
  most = '80.038751';
  await show();
  expect(button('Review margin').disabled).toBe(false);
  expect(field().value).toBe(most);
  const draft = { do: 'margin', market, change, amount: most, ...(change === 'take' ? { most: true } : {}) };
  expect(preview).toHaveBeenLastCalledWith(draft);
  await submit();
  expect(review.mock.calls).toEqual([[draft]]);
  await act(async () => {
    field().blur();
    field().focus();
  });
  most = '81.234567';
  await show();
  expect(field().value).toBe(most);
  await type('4');
  await type(most);
  most = '82';
  await show();
  expect(field().value).toBe('81.234567');
  await press('Max');
  await type('82.');
  most = '83';
  await show();
  expect(field().value).toBe('82.');
  await press('Max');
  await press('25%');
  most = '84';
  await show();
  expect(field().value).toBe('20.75');
  await press('Max');
  await press(change === 'take' ? 'Add' : 'Remove');
  expect(field().value).toBe('');
});

// Catches: rounding up past the removable amount, carrying Add across tabs, or treating an unknown price as safe.
test('fixed and percentage amounts floor to cents and removal warnings stay visible through Review', async () => {
  const words = 'The exchange would then close this trade before your stop can fill.';
  preview.mockImplementation((d) => ({
    ...answer,
    liquidation: { before: null, after: null },
    noLiquidationAfter: d.do === 'margin' && d.change === 'add',
    ownMargin: { ...own, most: d.do === 'margin' && d.change === 'take' ? '3.999' : '10.999' },
    problems: [{ field: 'size', weight: 'warns', words }],
  }));
  await show();
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Edit ETH exits"]')!.click());
  await act(async () => document.querySelector<HTMLElement>('dialog summary')!.click());
  await press('Edit margin');
  await press('$50');
  expect(field().value).toBe('10.99');
  expect(dialog()).toContain('LiquidationUnknown → None at size');
  await press('Remove');
  expect(field().value).toBe('');
  expect(pairs()).toContain('Max to remove$3.99');
  await press('25%');
  expect(field().value).toBe('0.99');
  await press('50%');
  expect(field().value).toBe('1.99');
  await press('Max');
  expect(field().value).toBe('3.999');
  expect(dialog()).toContain('LiquidationUnknown → Unknown');
  expect(dialog()).toContain(words);
  await press('Review margin');
  expect(review.mock.calls).toEqual([[{ do: 'margin', market, change: 'take', amount: '3.999', most: true }]]);
});

// Catches: a draft remaining actionable when a live row disappears or starts sharing the account's margin.
test('losing the isolated position takes the form away', async () => {
  await show();
  await open();
  await type('2');
  await show([{ ...row, marginMode: 'cross' }]);
  expect(dialog()).toContain('cross margin');
  expect(field()).toBeNull();
  await show([]);
  expect(dialog()).toContain('closed');
  expect(field()).toBeNull();
  expect(review).not.toHaveBeenCalled();
});

// Catches: "Am I safe?", Enter, Enter closing the window again without a stop, because its cross had the focus.
test('a stop that was offered stands ready: the next Enter reviews it, and the sheet opened by hand begins in the price', async () => {
  let popup!: (what: Popup) => void;
  function Offered() {
    const [modal, set] = useState<Popup | null>(null);
    popup = set;
    return (
      <Shell.Provider value={{ market, popup: set, review } as never}>
        {modal && typeof modal === 'object' && 'edit' in modal && <Edit item={modal.edit} {...(modal.stop ? { stop: modal.stop } : {})} />}
      </Shell.Provider>
    );
  }
  const plug = partial<Plug>({
    mode: 'test',
    positions: live([row]),
    markets: live([partial<Market>({ id: market, base: 'ETH', kind: 'perp', priceStep: () => '0.01' })]),
    who: live<Who>({ as: 'person', name: 'TEST', blocked: null }),
    preview,
    send,
  });
  await act(async () =>
    root.render(
      <Engine.Provider value={plug}>
        <Offered />
      </Engine.Provider>,
    ),
  );
  await act(async () => popup({ edit: row, stop: '1950' }));
  expect(document.activeElement?.textContent).toContain('Review exits');
  await act(async () => (document.activeElement as HTMLButtonElement).click());
  expect(review).toHaveBeenCalledWith({ do: 'protect', market, stop: '1950', target: 'keep' });
  expect(send).not.toHaveBeenCalled();
  await act(async () => popup(null as never));
  await act(async () => popup({ edit: row }));
  // Without an offer nothing waits on the button: the window begins in the price itself, marked, and Enter asks for the review of what was typed.
  // Catches: the cursor on the X, where typing did nothing and Enter closed the window (27 Dec 2026).
  expect(document.activeElement).toBe(field());
  expect(field().closest('.field')!.getAttribute('data-label')).toBe('Stop loss');
  expect([field().selectionStart, field().selectionEnd]).toEqual([0, field().value.length]);
  const enter = () =>
    act(async () => void field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })));
  review.mockClear();
  await type('');
  await enter();
  expect(review).not.toHaveBeenCalled();
  await type('1940');
  await enter();
  expect(review.mock.calls).toEqual([[{ do: 'protect', market, stop: '1940', target: 'keep' }]]);
  expect(send).not.toHaveBeenCalled();
});

// Catches: one letter in the stop's field taking the whole desk down ("Not an exact amount"), because the window compared it with the liquidation.
test.each(['h', '19e', '-', '12,5168.3'])(
  'a stop that is no price yet (%s) leaves the window standing, and only a price gets a review',
  async (typed) => {
    await show();
    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Edit ETH exits"]')!.click());
    await type(typed);
    expect(field().value).toBe(typed);
    expect(button('Review exits')?.disabled ?? true).toBe(true);
    await type('1905');
    expect(dialog()).toContain('doesn’t clear liquidation');
  },
);

// Catches: a trade that was added to has a stop for each part. Its window neither said that they follow the price nor let anybody take that off or on.
test('several stops that follow the price say so, and one that follows can take their place', async () => {
  const guard = (orderId: string, trigger: string) =>
    ({ orderId, kind: 'stop', trigger, covers: '0.5', state: 'armed', rests: 'exchange', trail: { by: 'percent', away: '2' } }) as const;
  const added: Position = {
    ...row,
    stop: { trigger: '1960', result: '-40', trail: { by: 'percent', away: '2' } } as never,
    guards: [guard('a', '1960'), guard('b', '1955')],
  };
  const plug = partial<Plug>({
    mode: 'test',
    positions: live([added]),
    markets: live([partial<Market>({ id: market, base: 'ETH', kind: 'perp', priceStep: () => '0.01' })]),
    who: live<Who>({ as: 'person', name: 'TEST', blocked: null }),
    trails: live(true),
    preview,
    send,
  });
  await act(async () =>
    root.render(
      <Engine.Provider value={plug}>
        <Shell.Provider value={{ market, popup: vi.fn(), review } as never}>
          <Edit item={added} />
        </Shell.Provider>
      </Engine.Provider>,
    ),
  );
  expect(document.body.textContent).toContain('0.5 at 1,960.0 follows by 2%');
  expect(document.body.textContent).toContain('0.5 at 1,955.0 follows by 2%');
  const trailing = document.querySelector<HTMLInputElement>('.stopField input[type=checkbox]')!;
  expect(trailing.checked).toBe(false);
  await act(async () => trailing.click());
  await act(async () => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Review exits')!.click());
  expect(review).toHaveBeenCalledWith(
    expect.objectContaining({ do: 'protect', target: 'keep', trail: expect.objectContaining({ by: 'percent' }) }),
  );
});
