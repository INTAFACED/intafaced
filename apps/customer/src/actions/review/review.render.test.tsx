// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeRef } from '@intafaced/contracts/actions/ref';
import type { ReviewedOrder, VenueReviewReady } from '@intafaced/contracts/trade-venue-review-procedures';
import type { ActionResult } from '../../features/trade';
import type { ApiResult } from '../../shared/api';
import { ReviewHost, useReview, type Confirmed, type Review } from './host';
import { ReviewSheet, type ReviewParts } from './ReviewSheet';
import { byAPerson, press, reviewReady } from './review.testkit';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ASOF = '2026-12-13T00:00:00.000Z';
const target = makeRef({ kind: 'market', venue: 'test-venue', symbol: 'ETH-PERP' });
const order: ReviewedOrder = {
  kind: 'place_order',
  symbol: 'ETH-PERP',
  side: 'sell',
  type: 'market',
  amount: '1',
  price: '2900',
  timeInForce: 'IOC',
  reduceOnly: false,
  clientOrderKey: 'order:test:1',
  builderFee: null,
};
const preview: VenueReviewReady['preview'] = {
  venueId: 'test-venue',
  asOf: ASOF,
  value: {
    symbol: 'ETH-PERP',
    kind: 'perpetual',
    lock: { asset: 'USDC', amount: '0' },
    role: 'taker',
    venueFee: { known: false },
    builderFee: { known: false },
    perpetual: null,
  },
};
const long = (size: string) => ({ side: 'long' as const, size });
const ready = (size = '1', pending: VenueReviewReady['pending'] = null) =>
  reviewReady({ target, order, preview, version: `long:${size}`, position: { before: long(size), after: null }, pending });
const ok = (data: VenueReviewReady): ApiResult<VenueReviewReady> => ({ ok: true, data });
const inFlight = (blocks: boolean) => ({
  side: 'sell' as const,
  size: '1',
  startedAt: ASOF,
  resolvesBy: '2026-12-13T00:02:00.000Z',
  blocks,
});

const quote = vi.fn<(closed: AbortSignal) => Promise<ApiResult<VenueReviewReady>>>();
const send = vi.fn<(confirmed: Confirmed) => Promise<ActionResult>>();
const refused = vi.fn();
const answered = vi.fn();
const SENT: ActionResult = {
  kind: 'outcome',
  outcome: { definite: true, accepted: true, venueRef: null, order: null, asOf: ASOF },
  reused: false,
  clientOrderId: null,
  nonce: '1',
};

let review: Review;
let steps: ReviewParts['steps'];
function Room() {
  review = useReview();
  return (
    <ReviewSheet
      review={review}
      title="Sell"
      testId="review"
      confirmLabel="Sell now"
      assets={{ base: 'ETH', quote: 'USDC' }}
      steps={steps}
      lines={() => <dd data-line="side" />}
      details={() => <dd data-line="lock" />}
      answer={review.shown?.answer ? <p data-testid="answer" /> : null}
    />
  );
}

const realScroll = Element.prototype.scrollIntoView;
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame'],
    now: Date.parse(ASOF),
  });
  for (const mock of [quote, send, refused, answered]) mock.mockReset();
  quote.mockResolvedValue(ok(ready()));
  send.mockResolvedValue(SENT);
  steps = undefined;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() =>
    root.render(
      <ReviewHost>
        <Room />
      </ReviewHost>,
    ),
  );
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  Element.prototype.scrollIntoView = realScroll;
  vi.useRealTimers();
});

const open = () => act(async () => review.open({ id: 'order.place', quote, send, refused, answered }));
const part = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const confirm = () => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Sell now')!;
const key = (type: 'keydown' | 'keyup', over: KeyboardEventInit = {}, at: EventTarget = document) =>
  act(async () => {
    at.dispatchEvent(byAPerson(new KeyboardEvent(type, { key: 'Enter', metaKey: true, bubbles: true, cancelable: true, ...over })));
  });
const later = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const FRAME = 16;
const painted = () => later(2 * FRAME);
async function confirmReview() {
  await painted();
  await press(confirm());
}
function broughtIntoView() {
  const brought: Element[] = [];
  Element.prototype.scrollIntoView = function (this: Element) {
    brought.push(this);
  };
  return brought;
}

describe('only a fresh press by a person, on figures they have seen, sends money', () => {
  // Catches: the keys that opened the review, still held down, confirming it too, so money goes out before anyone read a figure.
  it('a held ⌘↵ confirms nothing until Enter is let go and pressed again', async () => {
    await key('keydown');
    await open();
    await painted();
    await key('keydown', { repeat: true });
    await key('keydown');
    expect(send).not.toHaveBeenCalled();
    await key('keyup');
    await key('keydown');
    expect(send).toHaveBeenCalledTimes(1);
  });

  // Catches: Enter alone, a script, a press before the figures were on the screen, or a double click that sends twice.
  it('takes ⌘↵ or one real click, and nothing else', async () => {
    let answer: (value: ApiResult<VenueReviewReady>) => void = () => undefined;
    quote.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    await open();
    await key('keydown');
    expect(confirm().disabled).toBe(true);
    await act(async () => answer(ok(ready())));
    await later(FRAME);
    await key('keyup');
    await key('keydown');
    expect(send).not.toHaveBeenCalled();

    await painted();
    await key('keydown', { metaKey: false }, confirm());
    await act(async () => confirm().click());
    await act(async () => void confirm().dispatchEvent(byAPerson(new MouseEvent('click', { bubbles: true, detail: 2 }))));
    expect(send).not.toHaveBeenCalled();
    let sent: (value: ActionResult) => void = () => undefined;
    send.mockReturnValueOnce(new Promise((resolve) => (sent = resolve)));
    await painted();
    await act(async () => {
      for (let n = 0; n < 2; n++) confirm().dispatchEvent(byAPerson(new MouseEvent('click', { bubbles: true, detail: 1 })));
    });
    await confirmReview();
    await act(async () => sent(SENT));
    await confirmReview();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]![0]).toMatchObject({ id: 'order.place', key: 'order:test:1', order, guard: ready().guard });
    expect(answered).toHaveBeenCalledWith(SENT, order);
  });
});

describe('a step the person still owes holds the money', () => {
  // Catches: a higher risk tier, a loss limit or an unticked checklist that is shown in the window while Confirm works anyway.
  it('waits for the step, asks what else holds it on each press, and sends the risk tier that was accepted', async () => {
    let unticked = true;
    const step = (waits: boolean) => ({ waits, acceptedRiskTier: waits ? null : 3, parts: null, held: () => unticked });
    steps = step(true);
    await open();
    await painted();
    expect(confirm().disabled).toBe(true);
    unticked = false;
    await key('keydown');
    expect(send).not.toHaveBeenCalled();
    steps = step(false);
    await later(30_000);
    unticked = true;
    await confirmReview();
    expect(send).not.toHaveBeenCalled();
    unticked = false;
    await confirmReview();
    expect(send.mock.calls[0]![0].acceptedRiskTier).toBe(3);
  });

  // Catches: a step still owed at the top of a window the person has scrolled down, so that Confirm seems to do nothing.
  it('brings the step that holds the press into view', async () => {
    const brought = broughtIntoView();
    steps = { waits: false, acceptedRiskTier: null, parts: <p data-testid="step" />, held: () => true };
    await open();
    await confirmReview();
    expect(send).not.toHaveBeenCalled();
    expect(brought.map((el) => el.contains(part('step')))).toEqual([true]);
  });
});

describe('the review always shows what would be sent now', () => {
  // Catches: what the order does to the position, the highest fee or the price now under the details, out of sight, so a person confirms without them.
  it('starts with the order and what it does to the position, its highest fee and the price now', async () => {
    await open();
    const shown = [...part('review')!.querySelectorAll<HTMLElement>('[data-line]')].map((line) => line.dataset.line);
    expect(shown).toEqual(['side', 'position', 'highest-fee', 'price-now', 'lock']);
  });

  // Catches: figures that changed, said at the top of a window the person has scrolled down.
  it('brings the notice into view when the figures change', async () => {
    const brought = broughtIntoView();
    await open();
    await painted();
    expect(brought).toEqual([]);
    quote.mockResolvedValue(ok(ready('0.2')));
    await later(30_000);
    expect(brought.map((el) => el.contains(part('review-changed')))).toEqual([true]);
  });

  // Catches: the answer to the order out of sight, or "Nothing is sent until you confirm" still standing beside it.
  it('brings the answer to the order into view', async () => {
    const brought = broughtIntoView();
    await open();
    expect(confirm().getAttribute('aria-describedby')).toBe(part('review-keys')?.id);
    await confirmReview();
    expect(brought.map((el) => el.contains(part('answer')))).toEqual([true]);
    expect(part('review')?.querySelector('[data-line], [data-testid="answer"]')).toBe(part('answer'));
    expect(part('review-keys')).toBeNull();
  });

  // Catches: figures that moved under the finger: the person confirms long 1 and it sends against long 0.2.
  it('says that the position changed, and waits for a new look before it can be confirmed', async () => {
    await open();
    await painted();
    quote.mockResolvedValue(ok(ready('0.2')));
    await later(30_000);
    await painted();
    expect(part('review-changed')).not.toBeNull();
    expect(part('review')?.querySelector('[data-line="position"]')?.textContent).toContain('0.2');
    await confirmReview();
    expect(send).not.toHaveBeenCalled();
    await later(700);
    await confirmReview();
    expect(send.mock.calls[0]![0].guard.target.version).toBe('long:0.2');
  });

  // Catches: the server's "this changed while you signed" closing the review or sending again by itself.
  it('shows the figures again when the server refuses because they changed, and sends only on a new press', async () => {
    const message = 'your ETH-PERP position changed after you confirmed: it was long 1, it is long 0.2. Nothing was sent';
    send.mockResolvedValueOnce({ kind: 'refused', code: 'trade.venue_target_changed', message, beforeWallet: false });
    await open();
    quote.mockResolvedValue(ok(ready('0.2')));
    await confirmReview();
    expect(part('review-changed')?.textContent).toContain('it was long 1, it is long 0.2');
    expect(answered).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(1);
    await later(700);
    await confirmReview();
    expect(send).toHaveBeenCalledTimes(2);
  });

  // Catches: a price read a minute ago still taking Confirm while its new reading hangs.
  it('stops taking Confirm once its figures are too old, until new ones are on the screen', async () => {
    await open();
    await painted();
    let answer: (value: ApiResult<VenueReviewReady>) => void = () => undefined;
    quote.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await later(60_000);
    expect(part('review-reading')).not.toBeNull();
    await confirmReview();
    expect(send).not.toHaveBeenCalled();
    await act(async () => answer(ok(ready())));
    expect(part('review-reading')).toBeNull();
    await confirmReview();
    expect(send).toHaveBeenCalledTimes(1);
  });

  // Catches: an order still without an answer that the person isn't told about, or a key that stays on while it blocks.
  it('names an order still in flight, waits with it, and goes on once it has its answer', async () => {
    quote.mockResolvedValue(ok(ready('1', inFlight(true))));
    await open();
    await painted();
    expect(part('review-pending')?.dataset.blocks).toBe('true');
    expect(confirm().disabled).toBe(true);
    await key('keydown');
    expect(send).not.toHaveBeenCalled();
    quote.mockResolvedValue(ok(ready('0.5')));
    await later(5_000);
    await later(700);
    await painted();
    expect(part('review-pending')).toBeNull();
    await confirmReview();
    expect(send.mock.calls[0]![0].guard.target.version).toBe('long:0.5');
  });

  // Catches: a closed window whose read is still waiting for the venue, and asks it again for minutes.
  it('stops its reads when it closes', async () => {
    await open();
    const [closed] = quote.mock.calls[0]!;
    expect(closed.aborted).toBe(false);
    act(() => review.close());
    expect(closed.aborted).toBe(true);
  });

  // Catches: a first refusal left in an empty window instead of going back to the ticket with its reason.
  it('gives a refused first reading back to the ticket, with its reason', async () => {
    const no = { ok: false, reason: 'error', code: 'trade.venue_reduce_only_flip', message: 'TEST' } as const;
    quote.mockResolvedValue(no);
    await open();
    expect(part('review')).toBeNull();
    expect(refused).toHaveBeenCalledWith(no);
  });
});

describe('a send with no answer', () => {
  // Catches: "failed" or a live key shown for an order that may have landed, which invites a second signature.
  it('says the result is unknown and by when it settles, never asks to sign again, and then shows the new position', async () => {
    await open();
    quote.mockResolvedValue(ok(ready('1', inFlight(true))));
    send.mockRejectedValueOnce(new Error('the connection dropped'));
    await confirmReview();
    expect(answered).toHaveBeenCalledWith({ kind: 'unknown', clientOrderId: null, nonce: null }, order);
    expect(part('review-unknown')?.textContent).toMatch(/^Result unknown, resolves by .*\d/);
    expect(confirm().disabled).toBe(true);
    await confirmReview();
    expect(send).toHaveBeenCalledTimes(1);

    quote.mockResolvedValue(ok(ready('0.2')));
    await later(5_000);
    expect(part('review-unknown')?.textContent).toBe('It is settled. Your position now: long 0.2 ETH.');
    expect(confirm().disabled).toBe(true);
    const asked = quote.mock.calls.length;
    await later(60_000);
    expect(quote).toHaveBeenCalledTimes(asked);
  });
});
