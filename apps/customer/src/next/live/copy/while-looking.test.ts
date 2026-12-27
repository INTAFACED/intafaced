import { expect, it, vi } from 'vitest';
import type { Draft, Outcome, Plug, Preview, Reviewed } from '../../plug';
import type { CopyNow, Found } from '../../plug/copy';
import { cell } from '../cell';
import { whileLooking } from './while-looking';

const partial = <T>(one: Partial<T>): T => one as T;
const draft = partial<Draft>({ do: 'close all' } as Partial<Draft>);
const reviewed = partial<Reviewed>({ draft });

// Catches: an order they had typed for their own account, reviewed or sent while another account stands on the screen.
it('sends nothing of their own while they look at another account, also what was reviewed before, and everything again once they left', async () => {
  const accepted = partial<Outcome>({ result: 'accepted' } as Partial<Outcome>);
  const review = vi.fn<Plug['review']>(async () => reviewed);
  const send = vi.fn<Plug['send']>(async () => accepted);
  const now = cell<CopyNow>({ is: 'known', value: { at: 'none' }, at: 0 });
  const nothingOpen = partial<Preview>({ problems: [{ field: 'market', words: 'You have no open position.', weight: 'stops' }] });
  const orders = whileLooking(now, { preview: () => nothingOpen, review, send }, () => false);
  expect(orders.preview(draft)).toBe(nothingOpen);
  const mine = await orders.review(draft);
  expect(mine).toBe(reviewed);

  const found = partial<Found>({ address: null });
  const read = { at: 'read', found, asks: null, refused: null, made: null, visiting: true, looks: { back: '/trade' } } as const;
  now.set({ is: 'known', value: read, at: 1 });
  const words = 'You are looking at a borrowed account. Leave it first, then your own orders can be sent.';
  // "Close everything" beside a borrowed account with open trades never answers with their own empty one.
  expect(orders.preview(draft).problems).toEqual([{ field: 'account', words, weight: 'stops' }]);
  expect(await orders.review(draft)).toEqual({ refused: 'watching.look_only', words });
  const left = vi.fn();
  expect(await orders.send(reviewed, { left } as never)).toEqual({ result: 'refused', code: 'watching.look_only', words });
  expect(review).toHaveBeenCalledTimes(1);
  expect(send).not.toHaveBeenCalled();
  expect(left).not.toHaveBeenCalled();

  now.set({ is: 'known', value: { at: 'none' }, at: 2 });
  expect(orders.preview(draft)).toBe(nothingOpen);
  expect(await orders.send(reviewed)).toBe(accepted);
});

// Catches: an order for the play money of this browser that still leaves from a review that stood there when somebody's real trades came on the screen.
it('the play money of this browser sends nothing while a visitor looks at an address, and everything again once they are back', async () => {
  const accepted = partial<Outcome>({ result: 'accepted' } as Partial<Outcome>),
    send = vi.fn<Plug['send']>(async () => accepted),
    review = vi.fn<Plug['review']>(async () => reviewed),
    clear = partial<Preview>({ problems: [] }),
    now = cell<CopyNow>({ is: 'known', value: { at: 'reading', ahead: 0, made: null }, at: 0 }),
    orders = whileLooking(now, { preview: () => clear, review, send }, () => true);
  // Until it is there, what stands on the screen is still theirs.
  expect(await orders.review(draft)).toBe(reviewed);
  const found = partial<Found>({ address: '0x1' });
  now.set({ is: 'known', value: { at: 'read', found, asks: null, refused: null, made: null, visiting: true }, at: 1 });
  const words = 'You are looking at a public account. Leave it first, then your own orders can be sent.';
  expect(orders.preview(draft).problems).toEqual([{ field: 'account', words, weight: 'stops' }]);
  expect(await orders.review(draft)).toEqual({ refused: 'watching.look_only', words });
  expect(await orders.send(reviewed)).toEqual({ result: 'refused', code: 'watching.look_only', words });
  expect(send).not.toHaveBeenCalled();
  now.set({ is: 'known', value: { at: 'none' }, at: 2 });
  expect(await orders.send(reviewed)).toBe(accepted);
});
