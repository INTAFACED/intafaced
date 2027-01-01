// @vitest-environment happy-dom
// Catches: somebody who has been here before, or who followed a link to a market, and is stopped by a welcome they never asked for.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { placesOf } from './command/rows.ts';
import { comesNew } from '../../app/comes-new.ts';
import { around } from './around.ts';

const at = (to: string): URL => new URL(to, 'https://here.invalid');

describe('who is new here', () => {
  it.each([
    '/',
    '/home',
    '/home/',
    '/trade/futures',
    '/?utm_source=x',
    '/?try=some-branch',
    '/?from=film',
    '/?from=film&place=charts&layout=2',
  ])('welcomes a first visit at %s', (to) => expect(comesNew(at(to), [])).toBe(true));
  it.each([
    '/trade/futures?symbol=GOLD',
    '/trade/futures?symbol=BTC-PERP&stop=1',
    '/coin/BTC',
    '/trade',
    '/login',
    '/register?invite=0f6c0000-0000-4000-8000-000000000000',
    '/?anything=else',
    '/#trade',
    '/replay',
    '/follow',
    '/lab',
    // At the film's end they pressed one certain thing.
    '/?from=film&place=search',
    '/?from=film&place=home',
    '/?from=film&place=me',
  ])('leaves whoever comes by %s alone', (to) => expect(comesNew(at(to), [])).toBe(false));
  it('knows somebody who was here before by anything this browser kept for us', () => {
    for (const name of [
      'intafaced.next.around',
      'intafaced.next.desk-files',
      'intafaced.next.visitor.desk:boxes',
      'intafaced:push-device-owner',
    ])
      expect(comesNew(at('/'), [name])).toBe(false);
  });
  it('takes neither the film nor somebody else’s names for a visit', () => {
    expect(comesNew(at('/?from=film'), ['intafaced.next.film.desk', 'theme'])).toBe(true);
  });
  // The head script writes the function itself into the page (`app/boot.ts`), so it may lean on nothing beside it.
  it('stands on its own', () => {
    const alone = new Function(`return (${comesNew.toString()})`)() as typeof comesNew;
    expect(alone(at('/'), [])).toBe(true);
    expect(alone(at('/'), ['intafaced.next.around'])).toBe(false);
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

  it('opens for somebody new, and never again by itself once they have seen it', async () => {
    const first = await fresh();
    expect(first.asks(at('/'))).toBe(true);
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
    first.asks(at('/'));
    first.begin(false);
    first.at(3);
    vi.resetModules();
    const again = await fresh();
    expect(again.asks(at('/trade/futures'))).toBe(true);
    expect(again.begin(false)).toBe(true);
    expect(again.begins()).toBe(3);
  });
  it('stays away from somebody signed in, whose first visit was in another browser', async () => {
    const it_ = await fresh();
    it_.asks(at('/'));
    expect(it_.begin(true)).toBe(false);
    expect(it_.read()).toBe(null);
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
  it('keeps away where nothing can be kept, or it would come at every visit', async () => {
    vi.stubGlobal('localStorage', undefined);
    const it_ = await fresh();
    expect(it_.asks(at('/'))).toBe(false);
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
