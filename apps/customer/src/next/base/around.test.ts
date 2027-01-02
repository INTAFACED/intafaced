// @vitest-environment happy-dom
// Catches: anybody who is stopped by a tour they never asked for.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { placesOf } from './command/rows.ts';
import { asksAround } from '../../app/asks-around.ts';
import { around } from './around.ts';

const at = (to: string): URL => new URL(to, 'https://here.invalid');

// The owner threw the tour out of the first visit ("without a stupid tour"): a stranger begins at the two doors of Home.
describe('whose link asks for it', () => {
  it.each(['/?around', '/home?around', '/trade/futures?try=desk&from=film&layout=pro&around'])('opens at %s', (to) =>
    expect(asksAround(at(to))).toBe(true),
  );
  it.each(['/', '/home', '/trade/futures', '/?from=film', '/?utm_source=x', '/coin/BTC?around', '/login?around', '/?around#trade'])(
    'leaves whoever comes by %s alone',
    (to) => expect(asksAround(at(to))).toBe(false),
  );
  // The head script writes the function itself into the page (`app/boot.ts`), so it may lean on nothing beside it.
  it('stands on its own', () => {
    const alone = new Function(`return (${asksAround.toString()})`)() as typeof asksAround;
    expect(alone(at('/?around'))).toBe(true);
    expect(alone(at('/'))).toBe(false);
  });
});

describe('when it opens', () => {
  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
    sessionStorage.clear();
  });
  afterEach(() => vi.unstubAllGlobals());
  const fresh = async () => (await import('./around.ts')).around;

  it('opens for a link that asks for it, and never by itself', async () => {
    const first = await fresh();
    expect(first.asks(at('/?around'))).toBe(true);
    expect(first.begin(false)).toBe(true);
    expect(first.read()).toBe('open');
    first.at(0);
    first.over();
    vi.resetModules();
    const again = await fresh();
    expect(again.asks(at('/'))).toBe(false);
    expect(again.begin(false)).toBe(false);
    expect(again.read()).toBe(null);
  });
  it('goes on at the same page when the page loads again in the middle of it', async () => {
    const first = await fresh();
    first.asks(at('/?around'));
    first.begin(false);
    first.at(3);
    vi.resetModules();
    const again = await fresh();
    expect(again.asks(at('/trade/futures'))).toBe(true);
    expect(again.begin(false)).toBe(true);
    expect(again.begins()).toBe(3);
  });
  it('opens from a link that asks for it, also for somebody signed in who has seen it', async () => {
    localStorage.setItem('intafaced.next.around', 'seen');
    const it_ = await fresh();
    expect(it_.asks(at('/?around'))).toBe(true);
    expect(it_.begin(true)).toBe(true);
    expect(it_.begins()).toBe(0);
  });
  it('opens at its first page for whoever asks, however often they have seen it', async () => {
    localStorage.setItem('intafaced.next.around', 'seen');
    const it_ = await fresh();
    it_.asks(at('/'));
    it_.at(4);
    it_.over();
    it_.show();
    expect(it_.read()).toBe('open');
    expect(it_.begins()).toBe(0);
  });
});

// Catches: a phone offered a window it has no room for, and a second way into it while it is open.
it('is offered in the search line wherever it fits, and not while it stands there', () => {
  const offered = () =>
    placesOf({ here: () => null, open: () => undefined, places: [] }).flatMap((one) => (one.id === 'around' ? one.title : []));
  expect(offered()).toEqual([]);
  around.fits(true);
  expect(offered()).toEqual(['Show me around']);
  placesOf({ here: () => null, open: () => undefined })[0]!.go();
  expect(around.read()).toBe('open');
  expect(offered()).toEqual([]);
  around.over();
  around.fits(false);
});
