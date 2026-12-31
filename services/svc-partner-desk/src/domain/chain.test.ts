import { describe, expect, it } from 'vitest';
import { fits, sidesOf, type Seen, type Trade } from './chain.js';

/** Trades that lead through these positions, the first one at `from`, and each of them so much later than the one before. */
const way = (positions: number[], from: number, apart = 1_000): Trade[] =>
  positions.slice(1).map((to, n) => ({
    id: `${from}/${n}`,
    time: from + n * apart,
    from: BigInt(positions[n]!),
    to: BigInt(to),
    side: 'doubtful',
  }));
const seen = (...list: [at: number, position: number][]): Seen[] => list.map(([at, position]) => ({ at, position: BigInt(position) }));
/** The order was sent at 100,000. */
const SENT = 100_000;

describe('trades have one sequence, and nothing is moved to make a position fit', () => {
  it('1a. bought and sold by hand within the minute before, and then the order filled unseen: a trade is missing', () => {
    const hand = way([0, 2, 0], 60_000);
    expect(fits(hand, seen([99_900, 0], [SENT + 300, 2]))).not.toBe('fits');
    expect(fits(hand, seen([99_900, 0], [SENT + 300, 2], [SENT + 400_000, 2]))).toBe('missing');
    // The same three times, and with a trade after it that joins up with the hidden one.
    expect(fits(way([0, 2, 0, 2, 0, 2, 0], 60_000), seen([99_900, 0], [SENT + 400_000, 2]))).toBe('missing');
    expect(fits([...hand, ...way([2, 5], SENT + 9_000)], seen([99_900, 0], [SENT + 400_000, 5]))).toBe('missing');
    // It never arrived: nothing is missing.
    expect(fits(hand, seen([99_900, 0], [SENT + 300, 0], [SENT + 400_000, 0]))).toBe('fits');
    expect(fits(way([0, 2, 0, 2, 0, 2, 0], 60_000), seen([99_900, 0], [SENT + 300, 0]))).toBe('fits');
  });

  it.each([1, 8, 9, 16, 43, 2_000])(
    '3. one trade by hand in %i pieces of one millisecond, and an order that never arrived: nothing is missing',
    (n) => {
      const pieces = way(
        Array.from({ length: n + 1 }, (_, i) => i),
        60_000,
        0,
      );
      // In whatever way they are listed.
      expect(fits([...pieces].reverse(), seen([99_900, n], [SENT + 300, n]))).toBe('fits');
      expect(fits(pieces, seen([99_900, n], [SENT + 300_000, n + 2]))).toBe('missing');
      if (n > 1) expect(fits(pieces.slice(1), seen([99_900, 0], [SENT + 300_000, n]))).toBe('missing');
    },
  );

  it('what the account held before the order is some seconds old, and a trade by hand came in between: it counts where its time puts it', () => {
    // Read at 0, sold by hand, then the order brought it back to 0 unseen, and later something else down to -1 again.
    const hand = way([0, -1], 97_000);
    expect(fits(hand, seen([92_000, 0], [SENT + 5_000, 0], [SENT + 400_000, -1]))).toBe('unclear');
    expect(fits(hand, seen([92_000, 0], [SENT + 90_000, 0], [SENT + 400_000, -1]))).toBe('missing');
    // The order never arrived: it is at -1 from the trade on, and nothing is unclear about it.
    expect(fits(hand, seen([92_000, 0], [SENT + 5_000, -1], [SENT + 400_000, -1]))).toBe('fits');
  });

  it('there and back within one millisecond: what the account held before the order says where that began', () => {
    const both = way([0, 2, 0], 60_000, 0);
    const at = (before: number, now: number) => fits(both, seen([99_900, before], [SENT + 300_000, now]));
    expect([at(0, 0), at(2, 2)]).toEqual(['fits', 'fits']);
    expect([at(0, 2), at(2, 4), at(2, 0)]).toEqual(['missing', 'missing', 'missing']);
  });

  it('every position that was seen has to be the one to which the trades up to then lead', () => {
    const trades = way([0, 2, 0, 3], SENT + 100_000, 100_000);
    const at = (...list: [number, number][]) => fits(trades, seen([99_900, 0], ...list));
    expect(at([SENT + 50_000, 0], [SENT + 150_000, 2], [SENT + 250_000, 0], [SENT + 350_000, 3])).toBe('fits');
    // In whatever sequence the answers came, also from servers that are behind.
    expect(at([SENT + 350_000, 3], [SENT + 150_000, 2])).toBe('fits');
    expect(at([SENT + 50_000, 0], [SENT + 370_000, 0])).toBe('missing');
    // At 2 at a time when the trades say 0: another trade was there and back.
    expect(at([SENT + 270_000, 2], [SENT + 350_000, 3])).toBe('missing');
    expect(at([SENT + 201_000, 2], [SENT + 350_000, 3])).toBe('unclear');
  });

  it('without any trade, the position has to be the same all the time', () => {
    const at = (...now: number[]) => fits([], seen([99_900, 1], ...now.map((p, n): [number, number] => [SENT + n, p])));
    expect([at(1, 1), at(1, 4), at(4, 1)]).toEqual(['fits', 'missing', 'missing']);
  });
  it('a trade that is known to be from before the order or after it stays there, whatever its time says', () => {
    const [one] = way([0, 1], SENT + 500);
    expect(fits([{ ...one!, side: 'before' }], seen([SENT, 1], [SENT + 90_000, 1]))).toBe('unclear');
    expect(fits([{ ...one!, side: 'after' }], seen([SENT + 900, 1], [SENT + 90_000, 1]))).toBe('missing');
  });
});

describe('over 60,000 random markets', () => {
  let seed = 11;
  const random = (n: number) => (seed = (seed * 48_271) % 2_147_483_647) % n;
  /** Trades around the moment an order was sent, some within one millisecond, and what was seen of the position before and since. */
  function market() {
    let [position, time] = [random(5) - 2, SENT - 90_000];
    const start = position;
    const all: { id: string; from: number; to: number; time: number }[] = [];
    for (let n = random(12) + 1; n > 0; n -= 1) {
      time += random(3) === 0 ? 0 : random(40_000);
      const to = position + (random(2) === 0 ? 1 : -1) * (1 + random(3));
      all.push({ id: String(all.length), from: position, to, time });
      position = to;
    }
    const held = (at: number) => all.filter((t) => t.time <= at).at(-1)?.to ?? start;
    const read = SENT - random(10_000);
    const looks = [read, ...Array.from({ length: random(5) }, () => SENT + random(400_000)), Math.max(SENT, time) + 1 + random(60_000)];
    return {
      trades: sidesOf(
        all.map((t) => ({ ...t, from: BigInt(t.from), to: BigInt(t.to) })),
        () => undefined,
      ),
      seen: looks.map((at) => ({ at, position: BigInt(held(at)) })),
      last: position,
    };
  }
  const shown = (m: unknown) => JSON.stringify(m, (_, v: unknown) => (typeof v === 'bigint' ? Number(v) : v));

  it('with all trades there it always fits, and with one after the order hidden it never does', () => {
    let hidden = 0;
    for (let run = 0; run < 60_000; run += 1) {
      const m = market();
      const trades = [...m.trades].sort(() => random(3) - 1);
      if (fits(trades, m.seen) !== 'fits') throw new Error(`run ${run}: ${shown(m)}`);
      const later = m.trades.filter((t) => t.time > SENT);
      if (later.length === 0) continue;
      const gone = later[random(later.length)]!.id;
      hidden += 1;
      if (
        fits(
          trades.filter((t) => t.id !== gone),
          m.seen,
        ) === 'fits'
      )
        throw new Error(`run ${run}, without ${gone}: ${shown(m)}`);
    }
    expect(hidden).toBeGreaterThan(20_000);
  });

  it('the list stands still from some moment on: it only fits when the position was never seen anywhere else since', () => {
    for (let run = 0; run < 60_000; run += 1) {
      const m = market();
      const from = SENT + random(200_000);
      const trades = m.trades.filter((t) => t.time <= from);
      if (fits(trades, m.seen) !== 'fits') continue;
      const end = trades.at(-1)?.to ?? m.trades[0]!.from;
      for (const s of m.seen.filter((x) => x.at > from)) if (s.position !== end) throw new Error(`run ${run}: ${shown(m)}`);
    }
  });
});
