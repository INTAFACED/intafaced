// @vitest-environment happy-dom
import '../no-owner-stacks.testkit.ts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Known, Market, Plug } from '../../../plug';
import { CHANGED, type Noted, type Notes, type TradeNote } from '../../../plug/notes';
import { Engine } from '../core';
import { HouseIs } from '../../columns/kit.tsx';
import { OrderNote as Written } from '../../columns/note.tsx';
import { pressRow } from '../look/walk';
import { NotePanel } from './NotePanel';
import { OrderNote } from './OrderNote';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const TRADE = { market: 'BTC-PERP', openedAt: 1_000 };
const KEY = 'BTC-PERP:1000';
const note = (words: string, at: string): TradeNote => ({ trade: KEY, market: 'BTC-PERP', setup: null, words, at });

/** Our service, and one other device that writes to it. */
function service(first: TradeNote | null) {
  let stands = first;
  let known: Known<Noted>;
  const sent: { words: string; was: string | null; whose: string }[] = [];
  const watchers = new Set<() => void>();
  const say = (next: TradeNote | null) => {
    stands = next;
    known = { is: 'known', at: 0, value: { whose: 'ann a', of: new Map(next ? [[KEY, next]] : []), planned: new Map(), setups: [] } };
    for (const tell of watchers) tell();
  };
  say(first);
  const notes: Notes = {
    read: {
      read: () => known,
      watch: (f) => {
        watchers.add(f);
        return () => void watchers.delete(f);
      },
    },
    async write({ words }, was, whose) {
      sent.push({ words, was: was?.at ?? null, whose });
      if ((was?.at ?? null) !== (stands?.at ?? null)) return { refused: CHANGED, words: 'It was changed on another device.' };
      say(note(words, `at ${sent.length}`));
      return { ok: true };
    },
  };
  return { notes, sent, say };
}

let root: Root;
beforeEach(() => {
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
});
afterEach(() => act(async () => root.unmount()));
const press = (words: string) =>
  act(async () => [...document.querySelectorAll('button')].find((one) => one.textContent === words || one.title === words)!.click());
const type = (words: string) =>
  act(async () => {
    const box = document.querySelector('textarea')!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, words);
    box.dispatchEvent(new Event('input', { bubbles: true }));
  });

// Catches: a note from the phone silently lost because the desk had been open since before it, or what was just typed thrown away by the refusal.
test('a note that another device changed meanwhile is shown, and only a second save replaces it', async () => {
  const { notes, sent, say } = service(note('third test', 'one'));
  let closed = 0;
  await act(async () =>
    root.render(
      <Engine.Provider value={{ notes } as Plug}>
        <NotePanel about={TRADE} title="Note" close={() => (closed += 1)} />
      </Engine.Provider>,
    ),
  );
  expect(document.querySelector('textarea')!.value).toBe('third test');
  await type('third test of the high');
  await act(async () => say(note('from the phone', 'two')));
  expect(document.querySelector('textarea')!.value).toBe('third test of the high');
  await press('Save');
  expect(closed).toBe(0);
  expect(document.querySelector('[role=alert]')!.textContent).toContain('from the phone');
  expect(document.querySelector('textarea')!.value).toBe('third test of the high');
  await press('Save');
  expect(sent).toEqual([
    { words: 'third test of the high', was: 'one', whose: 'ann a' },
    { words: 'third test of the high', was: 'two', whose: 'ann a' },
  ]);
  expect(closed).toBe(1);
});

// Catches: a thought that is gone because the window was closed and not saved.
test('closing the window keeps what was typed', async () => {
  const { notes, sent } = service(null);
  let closed = 0;
  await act(async () =>
    root.render(
      <Engine.Provider value={{ notes } as Plug}>
        <NotePanel about={TRADE} title="Note" close={() => (closed += 1)} />
      </Engine.Provider>,
    ),
  );
  await type('late, I chased it');
  await press('Dismiss');
  expect([sent, closed]).toEqual([[{ words: 'late, I chased it', was: null, whose: 'ann a' }], 1]);
  // Nothing was changed since, so nothing is sent.
  await press('Dismiss');
  expect([sent.length, closed]).toEqual([1, 2]);
});

// Catches: a click into the note of a trade in a table presses that row too, and its replay starts while somebody writes.
test('a press inside the window leaves the row it was opened from alone', async () => {
  const { notes } = service(null);
  let rows = 0;
  await act(async () =>
    root.render(
      <Engine.Provider value={{ notes } as Plug}>
        <div onClick={pressRow}>
          <table>
            <tbody>
              <tr>
                <td>
                  <button onClick={() => (rows += 1)}>Play back</button>
                </td>
                <td className="plain">
                  <NotePanel about={TRADE} title="Note" close={() => {}} />
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </Engine.Provider>,
    ),
  );
  for (const where of ['textarea', 'form', 'label', 'dialog']) await act(async () => document.querySelector<HTMLElement>(where)!.click());
  expect(rows).toBe(0);
  await act(async () => document.querySelector<HTMLElement>('td.plain')!.click());
  expect(rows).toBe(1);
});

// Catches: "Save" or Enter in the note of an order sends the ticket it was opened from, whose form it stands in.
test('a note written at the order goes with the next trade there, and the ticket hears nothing of it', async () => {
  const { notes, sent } = service(null);
  let ticket = 0;
  const none = { is: 'known', value: [], at: 0 };
  const heard = () => void (ticket += 1);
  await act(async () =>
    root.render(
      <Engine.Provider value={{ notes, positions: { read: () => none, watch: () => () => {} } } as never}>
        <div className="summit">
          <form onSubmit={heard} onKeyDown={heard} onChange={heard}>
            <OrderNote m={{ id: 'BTC-PERP', base: 'BTC' } as Market} />
          </form>
        </div>
      </Engine.Provider>,
    ),
  );
  await act(async () => [...document.querySelectorAll('button')].find((one) => one.textContent === '+ Note')!.click());
  await vi.waitFor(() => act(async () => expect(document.querySelector('textarea')).not.toBeNull()));
  await type('second test of the low');
  await act(async () =>
    document
      .querySelector('textarea')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true, cancelable: true })),
  );
  expect(sent.map((one) => one.words)).toEqual(['second test of the low']);
  expect(ticket).toBe(0);
  expect(document.querySelector('form form')).toBeNull();
});

// Catches: what somebody typed beside an order is gone because they went on to the review without a press on "Save", or is kept although they cancelled.
test('a note beside an order is kept by whoever goes on, and not by whoever cancels', async () => {
  const { notes, sent } = service(null);
  await act(async () =>
    root.render(
      <HouseIs.Provider value={{ plug: { notes } } as never}>
        <Written market="BTC-PERP" held={null} />
        <button>Review</button>
      </HouseIs.Provider>,
    ),
  );
  const leave = (to: string | null) =>
    act(async () => {
      const next = to === null ? null : [...document.querySelectorAll('button')].find((one) => one.textContent === to)!;
      document.querySelector('textarea')!.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: next }));
    });
  await press('Write why you take this trade');
  await type('a thought');
  await leave('Cancel');
  await press('Cancel');
  expect(sent).toEqual([]);
  await press('Write why you take this trade');
  await type('a better one');
  await leave('Review');
  expect(sent.map((one) => one.words)).toEqual(['a better one']);
});
