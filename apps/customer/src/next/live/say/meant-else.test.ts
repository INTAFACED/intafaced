/** What a sentence says and the trade would not: then nothing is ready. TEST figures, own sentences. */
import { expect, it } from 'vitest';
import type { Market, Said } from '../../plug';
import { deps, plug } from '../../ui/desk/hundred-person.testkit.ts';
import { createSay } from './index.ts';

const say = (line: string): Said => plug.say(line, 'BTC-PERP'),
  words = (line: string): string => say(line).problems[0]?.words ?? '';

// Catches: "long palladium" was read as a Bitcoin long, because Bitcoin was on the chart and the word nobody knew was taken for talk.
it('never puts the market on screen in the place of one nobody knows', () => {
  for (const [line, name] of [
    ['palladium long with 300 dollars, no stop', 'palladium'],
    ['get me into porsche, 300 bucks, long', 'porsche'],
    ['short boeing with 200 bucks, three times', 'boeing'],
    ['please close my palladium position', 'palladium'],
    // Two or three words: "$200, or 200 BTC?" was asked about a market nobody named.
    ['sell porsche', 'porsche'],
    ['porsche long 200', 'porsche'],
    ['long porsche', 'porsche'],
  ] as const) {
    expect(say(line).draft, line).toBeNull();
    expect(words(line), line).toContain(`“${name}”`);
  }
  // Nothing else is named: the market on screen is meant.
  for (const line of ['long 200', 'buy now', 'sell half', 'close it', 'short here 300', 'kauf jetzt 200', 'long again', 'close position'])
    expect(words(line), line).not.toContain('No market here');
  expect(say('long 200 bucks no stop here please').draft).toMatchObject({ do: 'open', market: 'BTC-PERP', side: 'long' });
});

// Catches: "tesla long 200" asked "$200, or 200 DOT?". Home showed Tesla, its market carried no name, and the market on the chart took its place.
it('knows every market by the name the screen gives it', () => {
  const now = <T>(value: T) => ({ read: () => ({ is: 'known' as const, value, at: 0 }), watch: () => () => {} }),
    [one] = (deps.markets.read() as { value: readonly Market[] }).value,
    stock = (base: string): Market => ({ ...one!, id: `xyz:${base}-PERP`, base, name: null, group: 'stock' }),
    all = [...(deps.markets.read() as { value: readonly Market[] }).value, stock('TSLA'), stock('RKLB'), stock('MSTR')],
    read = createSay({
      ...deps,
      markets: now(all),
      quotes: now(Object.fromEntries(all.map((m) => [m.id, { mark: '100', bid: '100', ask: '100' }]))),
    });
  for (const [line, market] of [
    ['tesla long $200 no stop', 'xyz:TSLA-PERP'],
    ['short Tesla with 200 dollars, no stop', 'xyz:TSLA-PERP'],
    ['long rocket lab $200 no stop', 'xyz:RKLB-PERP'],
    ['long microstrategy $200 no stop', 'xyz:MSTR-PERP'],
  ] as const)
    expect(read(line, 'BTC-PERP').draft, line).toMatchObject({ do: 'open', market });
  // A word of every day stays one, though a company carries it.
  expect(read('long $200 no stop, same strategy', 'BTC-PERP').draft ?? null).not.toMatchObject({ market: 'xyz:MSTR-PERP' });
});

// Catches: $120 of somebody's own money became a trade of $120, or of 120 whole ether.
it('asks about own money with the size it makes, and never takes it for the trade', () => {
  const said = say('eth long with 120 dollars of my own money at 5x, no stop');
  expect(said.draft).toBeNull();
  expect(said.problems[0]?.words).toBe('$120 of your own at 5× is a trade of $600. Is that right?');
  expect(said.next).toEqual(['long eth $600 5x no stop']);
  expect(say(said.next[0]!).draft).toMatchObject({ do: 'open', market: 'ETH-PERP', size: { in: 'quote', amount: '600' }, leverage: '5' });
  expect(say('120 of my own on ether long, leverage five, no stop').draft).toBeNull();
  for (const line of [
    'my stake is 70 dollars, leverage ten, eth long, no stop',
    'eigenkapital 65 dollar, hebel acht, eth long, kein stop',
    'eth long, I’m bringing 55 dollars, leverage 6, no stop',
  ])
    expect(say(line).draft, line).toBeNull();
});

// Catches: "on my own" taken for own money, with a trade of several times the amount put forward for it.
it('asks which of the two is meant where “own” may be about something else, the typed size first', () => {
  for (const line of ['mein eigenanteil sind 75 dollar, hebel sechs, eth long, no stop', 'on my own now: long eth $75 at 6x no stop']) {
    const said = say(line);
    expect(said.draft, line).toBeNull();
    expect(said.problems[0]?.words, line).toBe('Is $75 your own money, or the size of the trade?');
    expect(said.next, line).toEqual(['long eth $75 6x no stop', 'long eth $450 6x no stop']);
  }
});

// Catches: what somebody is ready to lose became the size of the trade.
it('asks whether an amount is the loss or the size', () => {
  const said = say('buy eth, I can afford to lose 60 dollars on it, stop 5%');
  expect(said.draft).toBeNull();
  expect(said.problems[0]?.words).toBe('Is $60 what you may lose, or the size of the trade?');
  expect(said.next.map((line) => say(line).draft)).toMatchObject([
    { do: 'open', market: 'ETH-PERP', size: { in: 'risk', amount: '60' } },
    { do: 'open', market: 'ETH-PERP', size: { in: 'quote', amount: '60' } },
  ]);
  // Said as a risk, it is one.
  expect(say('eth long risk 60 dollars stop 5%').draft).toMatchObject({ size: { in: 'risk', amount: '60' } });
});

// Catches: a story about somebody else ended as an order.
it('makes no order out of a story', () => {
  for (const line of ['my neighbour went long eth with 300 dollars, no stop', 'mein nachbar hat 300 dollar eth long gekauft, kein stop']) {
    const said = say(line);
    expect(said.draft, line).toBeNull();
    expect(said.next, line).toEqual([]);
  }
});

// Catches: "my long" opened a new trade in the market on screen.
it('asks which trade gets more where only its side was said', () => {
  const said = say('add another 80 dollars on my long please');
  expect(said.draft).toBeNull();
  expect(said.next.length).toBeGreaterThan(0);
  for (const line of said.next) expect(line).toMatch(/^add \$80 to /);
});
