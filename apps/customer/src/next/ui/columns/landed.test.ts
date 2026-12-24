// @vitest-environment happy-dom
import { afterEach, expect, it } from 'vitest';
import type { Draft, Outcome } from '../../plug.ts';
import { standAt, visitOf } from '../glass/way-back.ts';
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
