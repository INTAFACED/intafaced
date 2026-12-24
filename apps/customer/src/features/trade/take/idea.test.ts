import { describe, expect, it } from 'vitest';
import { packIdea, readIdea, type Idea } from './idea';

// A link comes from a stranger. Whatever isn't exactly a market, a direction, an entry, a stop and a target is no link. TEST figures.
const idea: Idea = { market: 'xyz:TSLA', side: 'long', entry: '101.25', stop: '95', target: '130.5' };

describe('a trade as a link', () => {
  it('comes back as it went in, also without a stop or a target, and for a short', () => {
    const all: Idea[] = [
      idea,
      { ...idea, stop: null, target: null },
      { ...idea, side: 'short', stop: '110', target: '80' },
      // A stop that was moved past the entry is still theirs; whether it can be taken is asked elsewhere.
      { ...idea, stop: '103' },
    ];
    for (const one of all) expect(readIdea(packIdea(one)!)).toEqual(one);
  });
  // Catches: an amount, an account or a name that travels along with a trade somebody shares.
  it('holds the five parts and nothing else, whatever it is made from', () => {
    const more = { ...idea, size: '4', value: '405', owner: '0xabc', name: 'TEST' };
    expect(packIdea(more)).toBe('i1~xyz%3ATSLA~long~101.25~95~130.5');
  });
  it('makes none of a price that isn’t one', () => {
    for (const entry of ['0', '-3', '1e5', 'NaN', '', '1,5', '1.1234567890123']) expect(packIdea({ ...idea, entry }), entry).toBeNull();
  });
  it.each([
    ['nothing', ''],
    ['another kind of link', 'eyJ2IjoxfQ'],
    ['a part too few', 'i1~BTC~long~100~90'],
    ['a part too many, such as an amount', 'i1~BTC~long~100~90~120~5000'],
    ['another version', 'i2~BTC~long~100~90~120'],
    ['a direction there isn’t', 'i1~BTC~buy~100~90~120'],
    ['a market with a script in it', 'i1~%3Cscript%3E~long~100~90~120'],
    ['a market that can’t be read', 'i1~%E0%A4%A~long~100~90~120'],
    ['a market without a name', 'i1~~long~100~90~120'],
    ['a market that never ends', `i1~${'A'.repeat(41)}~long~100~90~120`],
    ['an entry of zero', 'i1~BTC~long~0~90~120'],
    ['an entry that isn’t a number', 'i1~BTC~long~1e9~90~120'],
    ['a negative stop', 'i1~BTC~long~100~-90~120'],
    ['a stop that isn’t said', 'i1~BTC~long~100~~120'],
    ['a price with a space', 'i1~BTC~long~100 ~90~120'],
    ['a price in other digits', 'i1~BTC~long~١٠٠~90~120'],
    ['a price that never ends', `i1~BTC~long~${'9'.repeat(13)}~90~120`],
    ['a target below a long', 'i1~BTC~long~100~90~95'],
    ['a target above a short', 'i1~BTC~short~100~110~120'],
  ])('refuses %s', (_, code) => {
    expect(readIdea(code)).toBeNull();
  });
});
