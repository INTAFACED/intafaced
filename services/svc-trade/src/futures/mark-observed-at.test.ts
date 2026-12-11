import { describe, expect, it } from 'vitest';
import { markSourceFromBook } from './mark-source.js';
import { markSourceFromDepth } from './mark-from-depth.js';
import type { EngineDepth } from '../spot/matching-client.js';

const AT = new Date('2030-01-01T00:00:00.000Z');
const seconds = (n: number) => n * 1_000;
const agoBy = (ms: number) => new Date(AT.getTime() - ms);




describe('markSourceFromBook precedence: the book’s stamp beats every clock', () => {

  it('a reader with no stamp of its own gets no quote — the injected clock is not stored', async () => {
    const src = markSourceFromBook({
      readBook: async () => ({ bestBid: '100', bestAsk: '102', last: null }),
      now: () => agoBy(seconds(90)),
    });
    expect(await src.quote({ marketId: 'm1', at: AT })).toBeNull();
  });


});

describe('matching depth without an observation time is not a quote', () => {
  it('a depth book with no observedAt yields no quote', async () => {
    const depth: EngineDepth = { bids: [['1999', '10']], asks: [['2001', '10']], sequence: 1 };
    const q = await markSourceFromDepth(async () => depth).quote({ marketId: 'm1', at: AT });
    expect(q).toBeNull();
  });

  it('an hour of no sequence movement is not stamped fresh by the caller clock', async () => {
    let depth: EngineDepth = { bids: [['1999', '10']], asks: [['2001', '10']], sequence: 42 };
    const src = markSourceFromDepth(async () => depth);
    const first = await src.quote({ marketId: 'm1', at: agoBy(seconds(3600)) });
    depth = { ...depth };
    const later = await src.quote({ marketId: 'm1', at: AT });

    expect(first).toBeNull();
    expect(later).toBeNull();
  });
});
