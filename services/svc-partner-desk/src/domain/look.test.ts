import { beforeEach, describe, expect, it } from 'vitest';
import { DEADLINE, Venue, doubt, named, trade } from '../../test/support/look-venue.js';
import { afterLook, firstHalf, isSecondLook, keyOf, searched, secondHalf, type Finding, type Standing } from './look.js';

let venue: Venue;
beforeEach(() => void (venue = new Venue()));
/** One whole look. `between` happens after the first half. */
async function look(between: () => void = () => undefined): Promise<Finding | undefined> {
  const first = await firstHalf(venue.asks(), venue.now, [doubt()]);
  between();
  return (await secondHalf(venue.asks(), first)).get('a');
}

describe('what one look says', () => {
  it('nothing shows the order, and nothing changed: it is absent, and both ends were asked for its status and the positions', async () => {
    expect(await look()).toEqual({ kind: 'absent' });
    expect(venue.asked).toEqual(['status', 'positions', 'trades', 'view', 'history', 'open orders', 'status', 'positions']);
  });

  it('an order that waits unseen is filled between the halves: the history of the second half names it', async () => {
    // The history names an order when it has ended, and the first half cannot see that it waits.
    const found = await look(() => {
      venue.history = [named('a', 'filled')];
      venue.position = 5n;
    });
    expect(found).toEqual({ kind: 'found', order: named('a', 'filled') });
  });

  it.each(['trades', 'view', 'history', 'open orders'])(
    'it is filled right after the %s were asked, and only the last positions show it',
    async (q) => {
      venue.after = { [q]: () => void (venue.position = 5n) };
      expect(await look()).toEqual({ kind: 'against', why: 'position' });
    },
  );
  it('nobody knows what the account held before the order: it stays in doubt, also when nothing changes any more', async () => {
    venue.before = null;
    expect(await look(() => void (venue.position = 5n))).toEqual({ kind: 'against', why: 'unclear' });
    expect(await look()).toEqual({ kind: 'against', why: 'unclear' });
  });

  it('another trade of the same account during the look ends nothing when the list explains it', async () => {
    const said = await look(() => {
      venue.trades.push(trade(0n, 3n, venue.now));
      venue.position = 3n;
    });
    expect(said).toEqual({ kind: 'absent' });
    expect(venue.asked.slice(-2)).toEqual(['newer trades', 'positions']);
  });
  it('and when it explains only a part of the change, the look does not count', async () => {
    const said = await look(() => {
      venue.trades.push(trade(0n, 3n, venue.now));
      venue.position = 8n;
    });
    expect(said).toEqual({ kind: 'against', why: 'position' });
  });
  it('a position in the middle that no trade leads to speaks against it, although the last one is as before', async () => {
    venue.after = { trades: () => void (venue.position = 5n), view: () => void (venue.position = 0n) };
    expect(await look()).toEqual({ kind: 'against', why: 'position' });
  });

  it('the overall view names it among the open orders: it is found at once, whatever the time of the view is, and nothing more is asked', async () => {
    venue.viewed.set('0xa', named('a', 'open'));
    venue.after = { trades: () => void (venue.stands = DEADLINE) };
    expect(await look()).toEqual({ kind: 'found', order: named('a', 'open') });
    expect(venue.arrived).toEqual([['a', named('a', 'open')]]);
    expect(venue.asked.at(-1)).toBe('view');
  });
  it('the row in the view cannot be read: that it is there is stored all the same, and the history is asked for the rest', async () => {
    venue.viewed.set('0xa', null);
    expect(await look()).toEqual({ kind: 'against', why: 'open' });
    expect(venue.arrived).toEqual([['a', null]]);
    expect(await look(() => void (venue.history = [named('a', 'filled')]))).toMatchObject({ kind: 'found' });
  });
  it.each<[string, () => void]>([
    ['the view', () => void venue.viewed.set('0xa', named('a', 'open'))],
    ['the status', () => void (venue.status = named('a', 'open'))],
  ])('%s names it, and then the look fails: that it arrived is stored already', async (_where, shows) => {
    shows();
    const others = [doubt(), doubt('b')];
    const first = await firstHalf({ ...venue.asks(), status: async (o) => (o.id === 'a' ? venue.status : null) }, venue.now, others);
    venue.fails.add('history');
    await expect(secondHalf(venue.asks(), first)).rejects.toThrow('history failed');
    expect(venue.arrived).toEqual([['a', named('a', 'open')]]);
  });
  it.each(['positions', 'view'])('the %s are from before the deadline: nothing is concluded', async (question) => {
    venue.stands = DEADLINE;
    venue.after = { [question === 'positions' ? 'trades' : 'history']: () => void (venue.stands = null) };
    expect(await look()).toEqual({ kind: 'too_old' });
  });
  it('the first answer about the positions comes from a server that is behind: it is asked again, and the look counts', async () => {
    let answers = 0;
    venue.stands = DEADLINE;
    // Every third answer is a new one.
    venue.after = {
      positions: () => {
        answers += 1;
        venue.stands = answers % 3 === 2 ? null : DEADLINE;
      },
      trades: () => void (venue.stands = null),
      'open orders': () => void (venue.stands = DEADLINE),
    };
    expect(await look()).toEqual({ kind: 'absent' });
    expect(venue.asked.filter((q) => q === 'positions')).toHaveLength(6);
  });
  it('the last positions are from before the deadline: nothing is concluded', async () => {
    expect(await look(() => void (venue.stands = DEADLINE))).toEqual({ kind: 'too_old' });
  });
});

it('the second look counts from the end of the first one, and not a moment too early', () => {
  expect(isSecondLook(null, 10_000, 300)).toBe(false);
  expect(isSecondLook(1_000, 1_299, 300)).toBe(false);
  expect(isSecondLook(1_000, 1_300, 300)).toBe(true);
});

it('the search after "not placed" counts for the day from when it began, and only when it saw everything', () => {
  expect(searched({ kind: 'absent' }, 700)).toBe(700);
  // What the member holds by now says nothing about this order any more.
  expect(searched({ kind: 'against', why: 'position' }, 700)).toBe(700);
  expect(searched({ kind: 'against', why: 'hole' }, 700)).toBeNull();
  expect(searched({ kind: 'against', why: 'open' }, 700)).toBeNull();
  expect(searched({ kind: 'too_old' }, 700)).toBeNull();
});

describe('what several looks say together', () => {
  const LAG = 300;
  /** One look after the other, each begun as early as it may be, and ten long. */
  function looks(...findings: Finding[]): Standing & { notPlaced: boolean } {
    let now = 1_000;
    let standing: Standing & { notPlaced: boolean } = { absentSince: null, contradiction: null, notPlaced: false };
    for (const finding of findings) {
      expect(standing.notPlaced).toBe(false);
      standing = afterLook(standing, { finding, look: { began: now, ended: now + 10 }, lagMs: LAG });
      now += 10 + LAG;
    }
    return standing;
  }
  const absent: Finding = { kind: 'absent' };
  const against = (why: 'open' | 'position' | 'hole' | 'unclear'): Finding => ({ kind: 'against', why });

  it('two in a row without a trace: not placed', () => {
    expect(looks(absent)).toEqual({ absentSince: 1_010, contradiction: null, notPlaced: false });
    expect(looks(absent, absent).notPlaced).toBe(true);
  });
  it.each(['position', 'hole', 'unclear'] as const)(
    '"%s" in between: the counting starts again, and two more in a row are needed',
    (why) => {
      expect(looks(absent, against(why))).toEqual({ absentSince: null, contradiction: why, notPlaced: false });
      expect(looks(absent, against(why), absent)).toEqual({ absentSince: 1_630, contradiction: null, notPlaced: false });
      expect(looks(absent, against(why), absent, absent).notPlaced).toBe(true);
    },
  );
  it('it stood among the open orders once: never "not placed" again, however many looks see no trace', () => {
    expect(looks(absent, against('open'), absent, absent, absent)).toEqual({ absentSince: null, contradiction: 'open', notPlaced: false });
    expect(looks(against('open'), against('position'), absent, { kind: 'too_old' }, absent, absent).contradiction).toBe('open');
  });
  it('a look that says nothing changes nothing', () => {
    expect(looks(absent, { kind: 'too_old' })).toEqual({ absentSince: 1_010, contradiction: null, notPlaced: false });
    expect(looks(absent, { kind: 'too_old' }, absent).notPlaced).toBe(true);
  });
});

describe('what we know ourselves about the account speaks too', () => {
  const order = (at: number, traded: bigint, listed: bigint) => ({ orders: [{ at, traded, listed }], trades: [] });
  it('another order traded by the answer of the venue, and no list shows it: the look says nothing, until a list does', async () => {
    venue.known = order(1_500, 2n, 0n);
    expect(await look()).toEqual({ kind: 'too_old' });
    venue.known = order(1_500, 2n, 1n);
    expect(await look()).toEqual({ kind: 'too_old' });
    venue.known = order(1_500, 2n, 2n);
    expect(await look()).toEqual({ kind: 'absent' });
  });
  it('what was answered after the look began does not make its lists old, the next look sees it', async () => {
    venue.known = order(venue.now + 1, 2n, 0n);
    expect(await look()).toEqual({ kind: 'absent' });
    expect(await look()).toEqual({ kind: 'too_old' });
  });
  it('a trade that an earlier list has shown is not on this one: it is from an older server', async () => {
    const f = trade(0n, 0n, 1_200);
    venue.known = { orders: [], trades: [{ at: 1_500, time: 1_200, key: keyOf(f) }] };
    expect(await look()).toEqual({ kind: 'too_old' });
    venue.trades = [f];
    expect(await look()).toEqual({ kind: 'absent' });
  });
  it('it is still missing a day after it was listed: it is gone for good, and the order can be gone with it', async () => {
    const DAY = 86_400_000;
    venue.known = { orders: [], trades: [{ at: 1_500, time: 1_200, key: keyOf(trade(0n, 0n, 1_200)) }] };
    venue.now = 1_500 + DAY - 1;
    expect(await look()).toEqual({ kind: 'too_old' });
    venue.now = 1_500 + DAY;
    expect(await look()).toEqual({ kind: 'against', why: 'hole' });
  });
  it('a position that does not fit is still said', async () => {
    venue.known = order(1_500, 2n, 0n);
    venue.position = 5n;
    expect(await look()).toEqual({ kind: 'against', why: 'position' });
  });
});

describe('20,000 random stories with several orders of one account, and lists that stand still from some moment on', () => {
  let seed = 7;
  const random = (n: number) => (seed = (seed * 48_271) % 2_147_483_647) % n;
  /**
   * The answer to order `a`, sent at 1,000, is lost. Up to four other ones of the same account trade, some at the same time. `answers`: the venue
   * answers all of those. Otherwise some of these answers are lost too, but the account was read before each was sent, and all came after `a`.
   */
  async function story(answers: boolean) {
    venue = new Venue();
    const arrived = random(2) === 0;
    const stands = random(3) === 0 ? Number.POSITIVE_INFINITY : 901 + random(1_200);
    const size = () => BigInt((1 + random(3)) * (random(2) === 0 ? 1 : -1));
    const orders = [
      ...(arrived ? [{ time: 1_000, by: size(), ours: false }] : []),
      ...Array.from({ length: random(5) }, (_, n) => ({ time: (answers ? 902 : 1_002) + 200 * n + random(150), by: size(), ours: true })),
    ].sort((a, b) => a.time - b.time);
    const known: { at: number; traded: bigint; listed: bigint }[] = [];
    let position = 0n;
    for (const { time, by, ours } of orders) {
      if (ours && time - 1 > DEADLINE) venue.noted.push({ at: time - 1, position });
      if (time <= stands) venue.trades.push(trade(position, position + by, time));
      if (ours && (answers || random(2) === 0))
        known.push({ at: time + 1, traded: by < 0n ? -by : by, listed: time <= stands ? (by < 0n ? -by : by) : 0n });
      position += by;
    }
    Object.assign(venue, { position, known: { orders: known, trades: [] }, now: 3_000 });
    const shown = arrived && 1_000 <= stands;
    // Where the lists go on they name the order itself.
    if (shown) venue.history = [named('a', 'filled')];
    const first = await look();
    venue.now += 10_000;
    return { arrived, keptUp: orders.every((o) => o.time <= stands), said: [first?.kind, (await look())?.kind] };
  }
  it.each([
    ['every other order was answered', true],
    ['some of these answers were lost too', false],
  ])('%s: an order that arrived is never absent, and one that did not is absent as soon as the lists keep up', async (_what, answers) => {
    let [there, gone] = [0, 0];
    for (let n = 0; n < 10_000; n += 1) {
      const { arrived, keptUp, said } = await story(answers);
      if (arrived) {
        there += 1;
        expect(said).not.toContain('absent');
      } else if (keptUp) {
        gone += 1;
        expect(said).toEqual(['absent', 'absent']);
      }
    }
    expect(Math.min(there, gone)).toBeGreaterThan(1_000);
  });
});
