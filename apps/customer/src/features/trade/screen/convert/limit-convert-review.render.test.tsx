// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MarketRow } from '../../../../data';
import { TestSessionProvider } from '../../../session';
import type { LimitRow } from './limit-convert-request';
import { LimitConvert } from './LimitConvert';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const MARKET = { symbol: 'ETH/USDT', base: 'ETH', quote: 'USDT', lotSize: '0.0001', tickSize: '0.01' } as MarketRow;
type Request = { symbol: string; side: 'buy' | 'sell'; amount: string; targetRate: string; clientLimitId: string };

let host: HTMLDivElement;
let root: Root;
let turn = 0;
let userId = '';
let rows: LimitRow[] = [];
let listDown = false;
let answers: Array<LimitRow['status'] | 'lost' | 'refused'> = [];
const placed: Request[] = [];

const rowOf = (request: Request, status: LimitRow['status']): LimitRow => ({
  id: `row-${request.clientLimitId}`,
  ...request,
  fromAsset: 'USDT',
  toAsset: 'ETH',
  status,
  quoteId: null,
  fillId: null,
  paid: null,
  received: null,
  endCode: null,
  createdAt: '2026-12-19T10:00:00.000Z',
  updatedAt: '2026-12-19T10:00:00.000Z',
});
const tools = {
  convertLimits: () =>
    Promise.resolve(listDown ? { ok: false, reason: 'unreachable', message: 'TEST list unread' } : { ok: true, data: [...rows] }),
  convertLimitPlace: (request: Request) => {
    placed.push(request);
    const answer = answers.shift() ?? 'waiting';
    if (answer === 'lost') return Promise.resolve({ ok: false, reason: 'uncertain', message: 'TEST the answer was lost' });
    if (answer === 'refused')
      return Promise.resolve({ ok: false, reason: 'error', code: 'ledger.insufficient_funds', message: 'TEST refused' });
    rows = [rowOf(request, answer), ...rows];
    return Promise.resolve({ ok: true, data: rowOf(request, answer) });
  },
  convertLimitCancel: () => Promise.resolve({ ok: true, data: null }),
} as never;

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-19T10:00:00.000Z') });
  turn += 1;
  userId = `u-limit-${turn}`;
  rows = [];
  listDown = false;
  answers = [];
  placed.length = 0;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = '';
  vi.useRealTimers();
});

const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
async function show(price: string | null = '2608.05', shown = true) {
  await act(async () =>
    root.render(
      <TestSessionProvider value={{ userId, api: {} }}>
        {shown ? (
          <LimitConvert tools={tools} market={MARKET} side="buy" from="USDT" to="ETH" available="1000" price={price} paused={false} />
        ) : null}
      </TestSessionProvider>,
    ),
  );
  await pass(0);
}
const keyNamed = (words: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === words) ?? null;
const review = () => document.querySelector<HTMLElement>('[data-testid="limit-review"]');
const line = (name: string) => review()?.querySelector(`[data-line="${name}"]`)?.textContent ?? null;
const press = async (words: string) => {
  const key = keyNamed(words);
  expect(key, `the key "${words}"`).not.toBeNull();
  await act(async () => key!.click());
  await pass(0);
};
const fill = (input: HTMLInputElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
async function fillForm(price: string | null = '2608.05') {
  await show(price);
  const [amount, target] = [...host.querySelectorAll<HTMLInputElement>('input')];
  await fill(amount!, '100');
  await fill(target!, '2500');
}
async function openReview() {
  await fillForm();
  await press('Review limit convert');
  await pass(800);
}

describe('A limit convert of money held here opens a review before anything is set aside (project-state decision PR #5078)', () => {
  // Catches: the key on the form sets money aside at once; types and lint cannot see
  // which press reaches the service.
  it('shows what will be set aside and sends nothing, and Cancel sends nothing', async () => {
    await openReview();
    expect(placed).toEqual([]);
    expect(review()).not.toBeNull();
    expect(line('spend')).toContain('100 USDT');
    expect(line('get-least')).toContain('0.04 ETH');
    expect(line('target')).toContain('2,500');
    expect(line('price-now')).toContain('2,608.05');
    await act(async () => review()!.querySelector<HTMLButtonElement>('button[aria-label="Cancel"]')!.click());
    await pass(800);
    expect(review()).toBeNull();
    expect(placed).toEqual([]);
  });

  // Catches: one review sets money aside twice when Confirm is pressed twice, or sends other figures than it showed.
  it('sends the reviewed request once, however often Confirm is pressed', async () => {
    await openReview();
    const confirm = keyNamed('Place limit convert')!;
    await act(async () => {
      confirm.click();
      confirm.click();
    });
    await pass(100);
    expect(placed).toHaveLength(1);
    expect(placed[0]).toMatchObject({ symbol: 'ETH/USDT', side: 'buy', amount: '100', targetRate: '2500' });
    expect(host.textContent).toContain('is set aside until it converts or you cancel');
  });

  // Catches: a review left open for minutes sends on a price the person read long ago, or calls its own age a change.
  it('reads the price again by itself when the review is left open, and one press then sends one request', async () => {
    await openReview();
    await show('2590');
    expect(line('price-now')).toContain('2,608.05');
    await pass(31_000);
    expect(placed).toEqual([]);
    expect(line('price-now')).toContain('2,590');
    expect(review()!.textContent).not.toContain('This changed while the review was open');
    await pass(800);
    await press('Place limit convert');
    expect(placed).toHaveLength(1);
  });

  // Catches: a request reviewed as one that waits converts at once, because the market reached the rate while it was read.
  it('asks again when the market reached the rate', async () => {
    await openReview();
    await show('2499');
    await press('Place limit convert');
    expect(placed).toEqual([]);
    expect(review()!.textContent).toContain('This changed while the review was open');
    expect(review()!.textContent).toContain('The market already meets your rate');
  });

  // Catches: money is set aside on a review with no price to judge it by.
  it('sends nothing while there is no live price', async () => {
    await openReview();
    await show(null);
    await press('Place limit convert');
    expect(placed).toEqual([]);
    expect(review()!.textContent).toContain('no live price');
  });

  // Catches: a lost answer is shown as set aside, or leaving the room and coming back lets a second one be placed while the
  // first may hold the money.
  it.each(['lost', 'placing'] as const)('holds an answer that reads "%s" as unknown until the service names it', async (answer) => {
    answers = [answer];
    await openReview();
    await press('Place limit convert');
    expect(placed).toHaveLength(1);
    expect(host.textContent).not.toContain('is set aside until');
    expect(host.textContent).toContain('We couldn’t confirm this limit convert');
    expect(keyNamed('Review limit convert')).toBeNull();
    await show('2608.05', false);
    await fillForm();
    expect(keyNamed('Review limit convert')).toBeNull();
    await press('Check again');
    expect(keyNamed('Review limit convert')).toBeNull();
    rows = [rowOf(placed[0]!, 'waiting')];
    await press('Check again');
    expect(host.textContent).not.toContain('We couldn’t confirm this limit convert');
    expect(keyNamed('Review limit convert')).not.toBeNull();
    expect(placed).toHaveLength(1);
  });

  // Catches: a request that never arrived locks the room for good, or is called gone while it may still arrive or while the
  // list cannot be read.
  it('lets a lost request go only once it can no longer arrive and the list does not name it', async () => {
    answers = ['lost'];
    await openReview();
    await press('Place limit convert');
    await pass(6 * 60_000);
    await press('Check again');
    expect(keyNamed('Review limit convert')).toBeNull();
    await pass(61_000);
    listDown = true;
    await press('Check again');
    expect(keyNamed('Review limit convert')).toBeNull();
    listDown = false;
    await press('Check again');
    expect(host.textContent).toContain('never reached us');
    await press('Review limit convert');
    await pass(800);
    await press('Place limit convert');
    expect(placed).toHaveLength(2);
    expect(placed[0]!.clientLimitId).not.toBe(placed[1]!.clientLimitId);
  });

  // Catches: a refusal is shown as money set aside, or its answer is asked for again under the same id.
  it('says a refusal as a refusal and gives the next try an id of its own', async () => {
    answers = ['refused', 'waiting'];
    await openReview();
    await press('Place limit convert');
    expect(host.textContent).not.toContain('is set aside until');
    await pass(1_000);
    await press('Review limit convert');
    await pass(800);
    expect(placed).toHaveLength(1);
    await press('Place limit convert');
    expect(placed).toHaveLength(2);
    expect(placed[0]!.clientLimitId).not.toBe(placed[1]!.clientLimitId);
  });
});
