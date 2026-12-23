// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SendReviewSheet } from '../screen/desk/SendReviewSheet';
import { useSendReview, type ReviewCheck, type ReviewRead } from './use-send-review';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const read = vi.fn<(ask: string) => Promise<ReviewRead<string>>>();
const check = vi.fn<(was: string) => Promise<ReviewCheck>>();
const send = vi.fn<(was: string) => Promise<void>>();

function Desk() {
  const review = useSendReview<string, string>({ scope: 'TEST', read, check, send, noAnswer: 'TEST no answer.' });
  return (
    <>
      <button type="button" onClick={() => void review.open('ask')}>
        Open
      </button>
      {review.shown ? (
        <SendReviewSheet review={review} testId="sheet" title="TEST" confirmLabel="Confirm" asOf={null}>
          <p data-testid="figures">{review.shown}</p>
        </SendReviewSheet>
      ) : null}
    </>
  );
}

let page: HTMLDivElement;
let root: Root;
const show = (value: 'visible' | 'hidden') => Object.defineProperty(document, 'visibilityState', { configurable: true, value });
beforeEach(async () => {
  vi.useFakeTimers();
  show('visible');
  read.mockReset().mockResolvedValue({ ok: true, value: 'first figures' });
  check.mockReset().mockResolvedValue('same');
  send.mockReset().mockResolvedValue(undefined);
  page = document.createElement('div');
  document.body.append(page);
  root = createRoot(page);
  act(() => root.render(<Desk />));
  await press('Open');
  await pass(700);
});
afterEach(() => {
  act(() => root.unmount());
  page.remove();
  Reflect.deleteProperty(document, 'visibilityState');
  vi.useRealTimers();
});

const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const key = (name: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === name)!;
async function press(name: string) {
  await act(async () => key(name).click());
  await pass(0);
}
const words = (testId: string) => document.querySelector(`[data-testid="${testId}"]`)?.textContent ?? null;
const takesAPress = () => !key('Confirm').disabled && key('Confirm').getAttribute('aria-disabled') !== 'true';

describe('a review left open keeps its own figures fresh', () => {
  // Catches: Confirm after 30 seconds sending nothing and blaming a change that never happened; only the clock and the calls show it.
  it('reads again at 30 seconds, says no change, and one Confirm sends the new figures once', async () => {
    read.mockResolvedValue({ ok: true, value: 'second figures' });
    await pass(29_000);
    expect(words('figures')).toBe('first figures');
    await pass(400);
    expect(words('figures')).toBe('second figures');
    expect(takesAPress()).toBe(false);
    expect(key('Confirm').disabled).toBe(false);
    await pass(700);
    expect(takesAPress()).toBe(true);
    expect(words('send-review-changed')).toBeNull();
    expect(words('send-review-problem')).toBeNull();
    expect(send).not.toHaveBeenCalled();
    await press('Confirm');
    expect(send.mock.calls).toEqual([['second figures']]);
  });

  // Catches: figures that did change while the trader looked away being swapped without a word.
  it('says so when the check found a change, and keeps saying it after the next quiet read', async () => {
    check.mockResolvedValue('changed');
    read.mockResolvedValue({ ok: true, value: 'moved figures' });
    await pass(30_000);
    expect(words('send-review-changed')).toContain('This changed');
    check.mockResolvedValue('same');
    await pass(31_000);
    expect(words('figures')).toBe('moved figures');
    expect(words('send-review-changed')).toContain('This changed');
    expect(send).not.toHaveBeenCalled();
  });

  // Catches: old figures staying confirmable because the read that should renew them failed.
  it('a failed read is said and holds Confirm until a read succeeds', async () => {
    read.mockResolvedValue({ ok: false, why: 'TEST venue down.' });
    await pass(31_000);
    expect(words('figures')).toBe('first figures');
    expect(words('send-review-problem')).toContain('TEST venue down.');
    expect(takesAPress()).toBe(false);
    await press('Confirm');
    await pass(20_000);
    expect(takesAPress()).toBe(false);
    expect(send).not.toHaveBeenCalled();
    read.mockResolvedValue({ ok: true, value: 'later figures' });
    await pass(6_000);
    await pass(700);
    expect(words('send-review-problem')).toBeNull();
    await press('Confirm');
    expect(send.mock.calls).toEqual([['later figures']]);
  });

  // Catches: a desk left in a hidden tab asking the venue all night, or its old figures taking a press on return.
  it('asks nothing while the tab is hidden, and reads again before it can be confirmed on return', async () => {
    show('hidden');
    await pass(600_000);
    expect(read).toHaveBeenCalledTimes(1);
    expect(check).not.toHaveBeenCalled();
    show('visible');
    read.mockResolvedValue({ ok: true, value: 'figures on return' });
    await press('Confirm');
    expect(send).not.toHaveBeenCalled();
    expect(words('figures')).toBe('figures on return');
    expect(words('send-review-changed')).toBeNull();
    expect(words('send-review-problem')).toContain('over 30 seconds old');
    await pass(700);
    await press('Confirm');
    expect(send.mock.calls).toEqual([['figures on return']]);
  });

  // Catches: a press while the figures are read again, or just after, that sends nothing and doesn't say so.
  it('a press during a re-read says that nothing was sent, and says it once more when the new figures are there', async () => {
    let answer: (facts: ReviewRead<string>) => void = () => undefined;
    read.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    await pass(29_500);
    await press('Confirm');
    expect(words('send-review-problem')).toContain('Nothing was sent: these figures are over 30 seconds old');
    await pass(5_000);
    expect(words('send-review-problem')).toContain('Nothing was sent');
    await act(async () => answer({ ok: true, value: 'second figures' }));
    expect(words('send-review-problem')).toContain('so nothing was sent and they were read again');
    expect(send).not.toHaveBeenCalled();
    await pass(700);
    await press('Confirm');
    expect(send.mock.calls).toEqual([['second figures']]);
  });

  it('a press just after a quiet re-read, before the new figures could be read, says that nothing was sent', async () => {
    await pass(29_500);
    expect(read).toHaveBeenCalledTimes(2);
    expect(words('send-review-problem')).toBeNull();
    await press('Confirm');
    expect(words('send-review-problem')).toContain('so nothing was sent and they were read again');
    expect(send).not.toHaveBeenCalled();
  });

  // Catches: the second press of a double click called a press that sent nothing, while the first one is on its way out.
  it('a double click on a review that may be confirmed sends once and says nothing else', async () => {
    let answer: (found: ReviewCheck) => void = () => undefined;
    check.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    await press('Confirm');
    await press('Confirm');
    expect(words('send-review-problem')).toBeNull();
    await act(async () => answer('same'));
    expect(send).toHaveBeenCalledTimes(1);
  });

  // Catches: a slow last check letting figures past 30 seconds through, or answering the press with nothing at all.
  it('a check that ends after the 30 seconds sends nothing and says why', async () => {
    await pass(28_000);
    let answer: (found: ReviewCheck) => void = () => undefined;
    check.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    await press('Confirm');
    await pass(5_000);
    expect(words('send-review-problem')).toContain('Reading the figures again');
    await act(async () => answer('same'));
    expect(send).not.toHaveBeenCalled();
    expect(words('send-review-problem')).toContain('nothing was sent');
    expect(words('send-review-changed')).toBeNull();
    await pass(700);
    await press('Confirm');
    expect(send).toHaveBeenCalledTimes(1);
  });
});
