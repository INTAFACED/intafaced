// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FormSpec, PerpSpec } from './actions';
import { flattenPlan, planOf, UnknownOutcome, type Closer } from './plan';
import { apply, getWorld } from './store';
import { closeBox, getReviewPaintedAt, getUi, openBox, push, registerReviewHost, submitReview } from './ui';

const long = (symbol: string, coin: string, size: string, margin: string) => ({
  symbol,
  coin,
  side: 'long' as const,
  size,
  entryPrice: '100',
  markPrice: '100',
  unrealisedPnl: '0',
  margin,
  leverageBps: 100000,
});

function seed() {
  const w = getWorld();
  w.ready = true;
  w.coins = [
    { coin: 'BTC', name: 'Bitcoin', perp: 'BTC-PERP', spot: 'BTC-USDC', last: '60000', change: '0.01', volume: '9' },
    { coin: 'ETH', name: 'Ethereum', perp: 'ETH-PERP', spot: 'ETH-USDC', last: '3000', change: '0.01', volume: '8' },
    { coin: 'SOL', name: 'Solana', perp: 'SOL-PERP', spot: 'SOL-USDC', last: '150', change: '0.01', volume: '7' },
  ];
  w.positions = [
    { ...long('BTC-PERP', 'BTC', '0.5', '3000'), markPrice: '60000', entryPrice: '58000' },
    { ...long('ETH-PERP', 'ETH', '2', '600'), markPrice: '3000', entryPrice: '2900' },
  ];
  w.orders = [];
  w.cash = { spot: '2500', futures: '1500' };
  w.held = {};
  w.feeBps = { spot: '10', perp: '5' };
}

const frames: FrameRequestCallback[] = [];
const host = document.createElement('div');
let stamp = 10_000_000;
let later = 5_000;

function reviewOpen(spec: FormSpec): number {
  later *= 2;
  vi.advanceTimersByTime(later);
  registerReviewHost(null);
  openBox();
  push({ v: 'review', spec }, false);
  registerReviewHost(host);
  stamp += 1_000;
  frames.shift()?.(stamp);
  frames.shift()?.(stamp + 16);
  return getReviewPaintedAt()! + 1;
}

describe('money reviews: flatten and futures orders', () => {
  const sent: string[] = [];
  const realRaf = globalThis.requestAnimationFrame;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_700_000_000_000);
    seed();
    sent.length = 0;
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
      if (url === '/__demo/order') sent.push(JSON.parse(String(init.body)).key);
      return Promise.resolve(new Response('{}'));
    });
    globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => frames.push(cb)) as typeof requestAnimationFrame;
    document.body.appendChild(host);
    closeBox(false);
  });
  afterEach(() => {
    registerReviewHost(null);
    host.remove();
    frames.length = 0;
    globalThis.requestAnimationFrame = realRaf;
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  // Catches: a flatten review that hides a position, its worst price, its freed margin or the shrink-only promise
  it('lists every open position with size, worst price, freed margin and that it can only shrink', () => {
    const plan = planOf({ form: 'flatten' })!;
    expect(plan.title).toBe('Close all 2 positions');
    const text = plan.lines.map((l) => `${l.label} = ${l.value}`).join('\n');
    expect(text).toMatch(/Bitcoin long 0\.5 BTC = worst about .+ · frees 3,000\.00 USDC/);
    expect(text).toMatch(/Ethereum long 2 ETH = worst about .+ · frees 600\.00 USDC/);
    expect(text).toMatch(/can only shrink/);
    expect(plan.problem).toBeNull();
    getWorld().positions = [];
    expect(planOf({ form: 'flatten' })).toBeNull();
  });

  // Catches: a second ⌘↵ closing positions again, or keys that are random rather than from the review
  it('sends once per position on a double ⌘↵, each with its own key from the review', () => {
    const at = reviewOpen({ form: 'flatten' });
    const plan = planOf({ form: 'flatten' })!;
    expect(submitReview({ form: 'flatten' }, plan, at)).toBe(true);
    expect(submitReview({ form: 'flatten' }, plan, at + 5)).toBe(false);
    expect(getWorld().positions).toEqual([]);
    expect(sent).toHaveLength(2);
    expect(sent[0]).toMatch(/^trial:flatten:balance:futures:all:v\d+:BTC-PERP$/);
    expect(sent[1]).toMatch(/^trial:flatten:balance:futures:all:v\d+:ETH-PERP$/);
    expect(getUi().toasts.some((t) => t.title === 'Closed all 2 positions')).toBe(true);
  });

  // Catches: one refused close hiding the others' results, or a second ⌘↵ retrying it
  it('shows each position’s outcome when one close is refused or unknown, and never sends again', () => {
    const calls: string[] = [];
    const closer: Closer = (symbol, part, freed, fee) => {
      calls.push(symbol);
      if (symbol === 'ETH-PERP') throw new Error('The venue refused it');
      apply.close(symbol, part, freed, fee);
    };
    const at = reviewOpen({ form: 'flatten' });
    const plan = flattenPlan(getWorld().positions, closer)!;
    expect(submitReview({ form: 'flatten' }, plan, at)).toBe(true);
    expect(getUi().host.phase).toBe('done');
    expect(getUi().host.outcomes?.map((o) => [o.symbol, o.status])).toEqual([
      ['BTC-PERP', 'closed'],
      ['ETH-PERP', 'refused'],
    ]);
    expect(getUi().stack.at(-1)?.v).toBe('review');
    vi.advanceTimersByTime(2_000);
    expect(submitReview({ form: 'flatten' }, plan, at + 2_000)).toBe(false);
    expect(calls).toEqual(['BTC-PERP', 'ETH-PERP']);
    expect(sent).toHaveLength(1);
    expect(getUi().toasts.some((t) => t.title === 'Closed 1 of 2 positions')).toBe(true);

    seed();
    const unknown: Closer = (symbol) => {
      throw new UnknownOutcome(`No answer yet for ${symbol}`);
    };
    const at2 = reviewOpen({ form: 'flatten' });
    expect(submitReview({ form: 'flatten' }, flattenPlan(getWorld().positions, unknown)!, at2)).toBe(false);
    expect(getUi().host.outcomes?.map((o) => o.status)).toEqual(['unknown', 'unknown']);
  });

  // Catches: a position that vanished before send being closed anyway, or another one put in its place
  it('skips a position that vanished before send and shows it, never substituting another', () => {
    const at = reviewOpen({ form: 'flatten' });
    const plan = planOf({ form: 'flatten' })!;
    getWorld().positions = [getWorld().positions[0]!, long('SOL-PERP', 'SOL', '10', '150')];
    expect(submitReview({ form: 'flatten' }, plan, at)).toBe(true);
    expect(getUi().host.outcomes?.map((o) => [o.symbol, o.status])).toEqual([
      ['BTC-PERP', 'closed'],
      ['ETH-PERP', 'skipped'],
    ]);
    expect(getWorld().positions.map((p) => p.symbol)).toEqual(['SOL-PERP']);
  });

  const perp = (over: Partial<PerpSpec>): PerpSpec => ({
    form: 'trade',
    market: 'perp',
    side: 'sell',
    coin: 'BTC',
    size: '0.5',
    leverage: '10',
    type: 'market',
    ...over,
  });
  const labels = (spec: PerpSpec) => planOf(spec)!.lines.map((l) => l.label);

  // Catches: reduce-only accepting a size that would flip the position
  it('refuses a reduce-only size larger than the position', () => {
    expect(planOf(perp({ size: '0.6', reduceOnly: true }))!.problem).toBe(
      'Reduce-only can’t be more than your Bitcoin long (0.5 BTC). That would flip it.',
    );
    expect(planOf(perp({ side: 'buy', reduceOnly: true }))!.problem).toBe('Reduce-only needs an open Bitcoin short to shrink.');
    expect(planOf(perp({ size: '0.5', reduceOnly: true }))!.problem).toBeNull();
  });

  // Catches: a flip looking like a reduce, or reduce-only looking like a reverse
  it('shows a flip and a reduce differently', () => {
    const flip = planOf(perp({ size: '0.8' }))!;
    expect(flip.danger).toBe(true);
    expect(flip.title).toMatch(/flipping your long/);
    expect(labels(perp({ size: '0.8' }))).toContain('Flips your position');
    expect(labels(perp({ size: '0.8' }))).not.toContain('Reduce only');
    expect(labels(perp({ size: '0.25', reduceOnly: true }))).toEqual(expect.arrayContaining(['Reduce only', 'Shrinks your position']));
    expect(labels(perp({ size: '0.25', reduceOnly: true }))).not.toContain('Flips your position');
    expect(planOf(perp({ size: '0.25', reduceOnly: true }))!.danger).toBe(false);
  });

  // Catches: leverage outside the market's range, an unclear size or a missing limit price getting through
  it('refuses leverage outside the demo range, unclear sizes and a missing limit price, in plain words', () => {
    expect(planOf(perp({ leverage: '60' }))!.problem).toBe('Leverage on Bitcoin goes from 1× to 50× in this demo market.');
    expect(planOf(perp({ coin: 'SOL', leverage: '25' }))!.problem).toBe('Leverage on Solana goes from 1× to 20× in this demo market.');
    expect(planOf(perp({ leverage: '0' }))!.problem).toMatch(/goes from 1×/);
    expect(planOf(perp({ size: '1.2.3' }))!.problem).toBe('That size isn’t clear. Type it like 0.25.');
    expect(planOf(perp({ size: '' }))!.problem).toBe('Type a size first.');
    expect(planOf(perp({ type: 'limit' }))!.problem).toBe('Type a clear limit price.');
  });

  // Catches: futures figures shown as facts on demo data
  it('labels margin, fee and liquidation as estimates on demo data', () => {
    const plan = planOf(perp({ side: 'buy', coin: 'ETH', size: '1' }))!;
    const byLabel = Object.fromEntries(plan.lines.map((l) => [l.label, l.value]));
    for (const label of ['Margin, estimate', 'Fee, estimate', 'Liquidation, estimate'])
      expect(byLabel[label]).toMatch(/estimate on demo data/);
  });

  // Catches: a futures order that only closes a position not going through the same one-press review
  it('sends a closing futures order once, through the same review', () => {
    const spec = perp({ size: '0.5', reduceOnly: true });
    const at = reviewOpen(spec);
    const plan = planOf(spec)!;
    expect(submitReview(spec, plan, at)).toBe(true);
    expect(submitReview(spec, plan, at + 3)).toBe(false);
    expect(getWorld().positions.map((p) => p.symbol)).toEqual(['ETH-PERP']);
    expect(sent).toHaveLength(1);
  });
});
