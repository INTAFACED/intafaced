// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { renewsItself, staysFor } from './renews';

const MINUTE = 60_000;
let there = '/assets/index-new.js',
  hidden = false,
  end: (() => void) | undefined;
const load = vi.fn(),
  hide = (is: boolean): void => {
    hidden = is;
    document.dispatchEvent(new Event('visibilitychange'));
  };
/** From when the part that looks is here: it is fetched after the first picture. */
const begin = async (quiet: () => boolean): Promise<void> => {
  end = renewsItself(quiet, load);
  await vi.dynamicImportSettled();
};
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(performance.timeOrigin + 31 * MINUTE);
  there = '/assets/index-new.js';
  hidden = false;
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  vi.spyOn(document, 'scripts', 'get').mockReturnValue([{ src: 'https://x.test/assets/index-old.js' }] as never);
  vi.stubGlobal('fetch', async () => new Response(`<script src="${there}"></script>`));
});
afterEach(() => {
  end?.();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  load.mockClear();
  sessionStorage.clear();
  document.body.replaceChildren();
});

// Catches: a page that loads itself again under somebody's hand, or for nothing.
it('renews an old page out of sight or untouched, and only for a newer version', async () => {
  await begin(() => true);
  await vi.advanceTimersByTimeAsync(10 * MINUTE);
  dispatchEvent(new Event('pointermove'));
  await vi.advanceTimersByTimeAsync(14 * MINUTE);
  expect(load).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(2 * MINUTE);
  expect(load).toHaveBeenCalledOnce();
  end?.();
  load.mockClear();
  sessionStorage.clear();

  there = '/assets/index-old.js';
  await begin(() => true);
  hide(true);
  await vi.advanceTimersByTimeAsync(5 * MINUTE);
  expect(load).not.toHaveBeenCalled();
  there = '/assets/index-new.js';
  await vi.advanceTimersByTimeAsync(10 * MINUTE);
  expect(load).toHaveBeenCalledOnce();
});

// Catches: a half-written amount, an order without its answer or an open window that is gone when they come back.
it('stays as it is while something is half done (money)', async () => {
  let quiet = false;
  const field = document.body.appendChild(document.createElement('input'));
  await begin(() => quiet);
  const later = async (): Promise<void> => {
    await vi.advanceTimersByTimeAsync(25 * MINUTE);
  };
  hide(true);
  await later();
  expect(load).not.toHaveBeenCalled();
  quiet = true;
  const back = staysFor(() => true);
  await later();
  expect(load).not.toHaveBeenCalled();
  field.value = '250';
  field.dispatchEvent(new Event('input', { bubbles: true }));
  back();
  await later();
  expect(load).not.toHaveBeenCalled();
  field.value = '';
  await later();
  expect(load).toHaveBeenCalled();
});

// Catches: an order that began while our server was asked for its version.
it('looks once more after the answer (money)', async () => {
  let quiet = true;
  vi.stubGlobal('fetch', async () => {
    quiet = false;
    return new Response(`<script src="${there}"></script>`);
  });
  await begin(() => quiet);
  hide(true);
  await vi.advanceTimersByTimeAsync(5 * MINUTE);
  expect(load).not.toHaveBeenCalled();
});

// Catches: a review that closes, or an order without its answer that goes out of sight, because somebody's first dollars came at that moment.
it('tells whoever wants to load it anew that something is half done (money)', async () => {
  let quiet = true;
  await begin(() => quiet);
  const may = (): boolean => dispatchEvent(new CustomEvent('intafaced:may-load-anew', { cancelable: true }));
  expect(may()).toBe(true);
  const back = staysFor(() => true);
  expect(may()).toBe(false);
  back();
  quiet = false;
  expect(may()).toBe(false);
  quiet = true;
  expect(may()).toBe(true);
});
