// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { forgetDeviceSessionKeys } from '../../shared/device-session-key';
import { FRAME } from '../base/first-picture';
import { createLastPicture, EVERY_MS, QUIET_MS } from './last-picture';
import type { Store } from './store';

const here = <T>(first: T): Store<T> & { set(next: T): void } => {
  let now = first;
  const all = new Set<() => void>();
  return {
    read: () => now,
    watch: (f) => {
      all.add(f);
      return () => void all.delete(f);
    },
    set(next) {
      now = next;
      for (const f of all) f();
    },
  };
};
const ANN = 'intafaced.next.ann.last-picture',
  BEN = 'intafaced.next.ben.last-picture',
  NOBODY = 'intafaced.next.visitor.last-picture';
const stops: (() => void)[] = [];
const visit = (user: string | null, account: string | null = user && `${user}:one`) => {
  const whose = { userId: here(user), account: here(account), visits: here(user === null), hidden: here(false) },
    { keep, start } = createLastPicture(whose);
  stops.push(start());
  return { ...whose, keep: (draw: Parameters<typeof keep>[0]) => stops.push(keep(draw)) };
};
const picture = () => Promise.resolve({ url: 'data:image/webp;base64,AA' });
const see = (is: 'visible' | 'hidden') => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => is });
  document.dispatchEvent(new Event('visibilitychange'));
};
/** Somebody looks at another tab. */
const leaves = async () => {
  see('hidden');
  await vi.advanceTimersByTimeAsync(1);
};
const kept = () => Object.keys(localStorage).filter((name) => name.endsWith('.last-picture'));

beforeEach(() => {
  vi.useFakeTimers();
  see('visible');
});
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  localStorage.clear();
  document.getElementById(FRAME)?.remove();
  vi.useRealTimers();
});

it('is taken when nobody looks, and in a quiet moment for a page that is only closed', async () => {
  const draw = vi.fn(picture),
    ann = visit('ann');
  ann.keep(draw);
  for (let at = 0; at < 30_000; at += 1_000) {
    dispatchEvent(new Event('pointermove'));
    await vi.advanceTimersByTimeAsync(1_000);
  }
  expect(draw).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(QUIET_MS + 5_000);
  expect(draw.mock.calls).toEqual([['ann']]);
  expect(JSON.parse(localStorage.getItem(ANN)!)).toEqual({ account: 'ann:one', url: 'data:image/webp;base64,AA' });
  await vi.advanceTimersByTimeAsync(EVERY_MS - 20_000);
  expect(draw).toHaveBeenCalledTimes(1);
  await leaves();
  expect(draw).toHaveBeenCalledTimes(2);
});

// Catches: the last person's screen left on the device after they signed out, for whoever signs in next, or after their account changed.
it('is gone at sign-out, at another account and for the next person', async () => {
  const ann = visit('ann');
  ann.keep(picture);
  await leaves();
  expect(kept()).toEqual([ANN]);
  // Until the exchange has answered nobody knows which account it is. That is no change.
  ann.account.set(null);
  ann.account.set('ann:one');
  expect(kept()).toEqual([ANN]);
  document.documentElement.append(Object.assign(document.createElement('div'), { id: FRAME }));
  ann.account.set('ann:copy');
  expect(kept()).toEqual([]);
  // Also the one that still stood on the page.
  expect(document.getElementById(FRAME)).toBeNull();

  see('visible');
  await vi.advanceTimersByTimeAsync(20_000);
  await leaves();
  expect(kept()).toEqual([ANN]);
  forgetDeviceSessionKeys();
  expect(kept()).toEqual([]);

  localStorage.setItem(ANN, '{"account":"ann:one","url":""}');
  localStorage.setItem(NOBODY, '{"account":"visitor","url":""}');
  const ben = visit(null);
  expect(kept()).toHaveLength(2);
  ben.userId.set('ben');
  expect(kept()).toEqual([]);
  localStorage.setItem(BEN, '{"account":"ben:one","url":""}');
  localStorage.setItem(ANN, '{"account":"ann:one","url":""}');
  visit('ben');
  expect(kept()).toEqual([BEN]);
});

// Catches: amounts on the device of somebody who asked that nobody sees them.
it('is gone and never taken while their amounts are hidden', async () => {
  const ann = visit('ann'),
    draw = vi.fn(picture);
  ann.keep(draw);
  await leaves();
  expect(kept()).toEqual([ANN]);
  ann.hidden.set(true);
  expect(kept()).toEqual([]);
  see('visible');
  await vi.advanceTimersByTimeAsync(2 * EVERY_MS);
  await leaves();
  expect(draw).toHaveBeenCalledTimes(1);
  expect(kept()).toEqual([]);
});

// Catches: Ann's screen kept under Ben's name or under another account, because one changed while the picture was drawn.
it.each([
  ['somebody else', (now: ReturnType<typeof visit>) => (now.userId.set('ben'), now.account.set('ben:one'))],
  ['another account', (now: ReturnType<typeof visit>) => now.account.set('ann:copy')],
  ['nobody', (now: ReturnType<typeof visit>) => (now.userId.set(null), now.account.set(null))],
  ['hidden amounts', (now: ReturnType<typeof visit>) => now.hidden.set(true)],
])('keeps nothing when it is %s by the time it is drawn', async (_, change) => {
  let done!: (is: { url: string }) => void;
  const ann = visit('ann');
  ann.keep(() => new Promise((go) => (done = go)));
  await leaves();
  change(ann);
  done({ url: 'hers' });
  await vi.advanceTimersByTimeAsync(1);
  expect(kept()).toEqual([]);
});

it('keeps nothing as long as nobody can say whose account it is, and a visitor’s own', async () => {
  const draw = vi.fn(picture),
    ann = visit('ann', null);
  ann.keep(draw);
  await leaves();
  expect(draw).not.toHaveBeenCalled();
  see('visible');
  const nobody = visit(null);
  nobody.keep(draw);
  await leaves();
  expect(kept()).toEqual([NOBODY]);
});
