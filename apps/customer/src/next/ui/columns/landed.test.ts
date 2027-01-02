// @vitest-environment happy-dom
import '../desk/no-owner-stacks.testkit.ts';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { Draft, Outcome } from '../../plug.ts';
import { standAt, useWayBack, visitOf } from '../glass/way-back.ts';
import { tellPressed } from './landed.ts';
import type { Page } from './trail.ts';

const close = { do: 'close', market: 'ETH-PERP', share: '1', kind: 'market' } as Draft;
const accepted = { result: 'accepted', filled: '1', price: null, orders: ['0xclose'], protected: false } as Outcome;
const coin: Page = { k: 'coin', id: 'ETH' };
const at = (...trail: Page[]) => history.replaceState({ glass: 1, s: { room: 'home', trail } }, '');
afterEach(() => history.replaceState(null, ''));

// Catches: a reload in the middle of a close that is silent about it, and one that opens the review again, from where it could be sent twice.
it('lands on the trade after a reload in the middle of a press, and never on its review', () => {
  at(coin, { k: 'sure', draft: close });
  expect(standAt(undefined).trail).toEqual([coin]);
  tellPressed(close);
  expect(standAt(undefined).trail).toEqual([coin, { k: 'deal', market: 'ETH-PERP', id: null }]);
  tellPressed(null);
  expect(standAt(undefined).trail).toEqual([coin]);
});

it('lands on the trade a receipt is about, and says so in the address', () => {
  const done: Page = { k: 'done', draft: close, out: accepted, words: '' };
  expect(visitOf({ room: 'home', trail: [coin, done] })).toEqual({ room: 'deal', market: 'ETH-PERP', part: '0xclose' });
  at(coin, done);
  expect(standAt(undefined).trail.at(-1)).toEqual({ k: 'deal', market: 'ETH-PERP', id: '0xclose' });
  // Nothing went out, or it was no trade at all.
  at(coin, { ...done, out: { result: 'refused', code: 'x', words: 'No.' } });
  expect(standAt(undefined).trail).toEqual([coin]);
  at(coin, { ...done, draft: { ...close, market: 'HYPE-USDC' } as Draft });
  expect(standAt(undefined).trail).toEqual([coin]);
});

// Catches: Back circling through sign-in or reopening a review after it was sent (#17718, #17781). Reload tests start with the final entry.
it('uses the sign-in step for its destination and the review step for its receipt', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const root = createRoot(document.createElement('div')),
    restore = vi.fn();
  function Browser({ trail, under }: { trail: Page[]; under: boolean }) {
    useWayBack({ room: 'home', trail }, restore, undefined, under);
    return null;
  }
  const visit = (trail: Page[], under = false) => act(() => root.render(createElement(Browser, { trail, under })));
  try {
    visit([]);
    history.pushState({ login: true }, '');
    const depth = history.length;
    visit([coin], true);
    expect(history.state).toEqual({ login: true });
    visit([coin]);
    expect(history.length).toBe(depth);
    const back: unknown = history.state;
    expect(back).toMatchObject({ s: { trail: [coin] } });
    visit([coin, { k: 'sure', draft: close }]);
    expect(history.length).toBe(depth + 1);
    visit([coin, { k: 'done', draft: close, out: accepted, words: '' }]);
    expect(history.length).toBe(depth + 1);
    expect(standAt(undefined).trail.at(-1)).toEqual({ k: 'deal', market: 'ETH-PERP', id: '0xclose' });
    window.dispatchEvent(new PopStateEvent('popstate', { state: back }));
    expect(restore).toHaveBeenCalledWith({ room: 'home', trail: [coin] });
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

// Catches: Back from a payment that leads to the move its money came with, which leads to the payment again at once: nobody gets out of that (#21516).
it('lets a payment take the step of the move that brought its money, and of no other move', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const root = createRoot(document.createElement('div')),
    pays = { k: 'pay', link: true, amount: '40', opened: 1 } as const;
  function Browser({ trail }: { trail: Page[] }) {
    useWayBack({ room: 'money', trail }, () => undefined);
    return null;
  }
  const visit = (...trail: Page[]) => act(() => root.render(createElement(Browser, { trail })));
  try {
    visit();
    visit({ k: 'move', id: 'm1', pays });
    const depth = history.length;
    visit(pays);
    expect(history.length).toBe(depth);
    expect(history.state).toMatchObject({ s: { trail: [pays] } });
    visit({ k: 'move', id: 'other' });
    visit(pays);
    expect(history.length).toBe(depth + 2);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
