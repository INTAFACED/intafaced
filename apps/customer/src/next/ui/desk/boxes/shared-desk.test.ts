// @vitest-environment node
import { groupPageChangeSchema } from '@intafaced/contracts/trade-group-page';
import { describe, expect, it } from 'vitest';
import { first, kinds, PRESETS, ready, read, written, type Desk, type Desks } from './desks';
import { marketsIn, pictureOf, sharedOf, taken } from './shared-desk';

const chart = (link: 0 | 1 | 2, more: object = {}) => ({ kind: 'chart', link, market: null, chosen: undefined, ...more }) as const;
const desk: Desk = {
  tree: {
    dir: 'row',
    sizes: [700, 400, 300],
    parts: [
      { g: 'g1', tabs: ['chart1', 'chart2'], on: 'chart1' },
      { dir: 'col', sizes: [300, 300, 200], parts: ['small1', 'small2', 'scan1'].map((id) => ({ g: `g-${id}`, tabs: [id], on: id })) },
      { g: 'g3', tabs: ['ticket1'], on: 'ticket1' },
    ],
  },
  boxes: {
    chart1: chart(1, {
      chosen: {
        step: '4h',
        style: 'candles',
        scale: 'log',
        studies: [
          { key: 'a', id: 'rsi', p: [14] },
          { key: 'b', id: 'own-line-of-mine', p: [] },
        ],
        vs: ['BTC-PERP'],
        somethingPrivate: 'my own note',
      },
    }),
    chart2: chart(2),
    small1: chart(0, { market: 'SOL-PERP', hand: true }),
    // The desk found this one: it is what the leader has open.
    small2: chart(0, { market: 'DOGE-PERP', found: 'DOGE-PERP', passed: ['HYPE-PERP'] }),
    scan1: { kind: 'scanner', link: 2, market: null, chosen: { span: 4, when: [], scan: 'my-scan' } },
    ticket1: { kind: 'ticket', link: 1, market: null, chosen: { size: '25000' } },
  },
};
const leader: Desks = {
  ...first(),
  all: [...first().all, { id: 'own-1', name: 'Mornings', made: null, at: { laptop: desk } }],
  links: { 2: 'ETH-PERP', 3: 'XRP-PERP' },
};
const shared = sharedOf(leader, leader.all.at(-1)!, kinds)!;

describe('a desk that is shared', () => {
  // Catches: what the leader has open, or how large they trade, told to every member.
  it('takes along what they chose, and nothing that says what they hold', () => {
    const said = JSON.stringify(shared);
    for (const hidden of ['DOGE', 'HYPE', 'XRP', '25000', 'my own note', 'own-line-of-mine', 'my-scan']) expect(said).not.toContain(hidden);
    expect(marketsIn(shared).sort()).toEqual(['BTC-PERP', 'ETH-PERP', 'SOL-PERP']);
    expect(shared.at.laptop!.boxes['chart1']!.chosen).toMatchObject({ step: '4h', scale: 'log', studies: [{ id: 'rsi' }] });
  });
  it('fits what our service takes, each of the ready ones too', () => {
    for (const made of PRESETS) {
      const one = sharedOf(
        leader,
        leader.all.find((x) => x.made === made)!,
        kinds,
      );
      expect(groupPageChangeSchema.safeParse({ desk: one }).success, made).toBe(true);
      expect(pictureOf(one!, { w: 1702, h: 918 }, kinds).length, made).toBeGreaterThan(1);
    }
    expect(groupPageChangeSchema.safeParse({ desk: shared }).success).toBe(true);
  });
});

describe('taking a shared desk', () => {
  const mine: Desks = {
    ...first(),
    on: 'own-9',
    all: [...first().all, { id: 'own-9', name: 'Mornings', made: null, at: { wide: ready('scalp', 2500, 1200, kinds) } }],
    links: { 2: 'BTC-PERP' },
  };
  const kept = { ...(written(mine) as object), by: { tab: 3 }, later: 'what only a newer version knows' };

  // Catches: somebody's own desk, its name, its markets or the one in front changed by a copy.
  it('adds one and leaves every other as it was', () => {
    const before = JSON.stringify(kept),
      got = taken(kept, shared, kinds);
    if ('no' in got) throw new Error(got.no);
    const next = got.next as typeof kept & { all: unknown[]; links: object };
    expect(JSON.stringify(kept)).toBe(before);
    expect({ ...next, all: next.all.slice(0, -1), links: null }).toEqual({ ...JSON.parse(before), links: null });
    expect(next.links).toEqual({ 2: 'BTC-PERP' });
    expect(got.name).toBe('Mornings 2');
    const { desks, hurt } = read(next, kinds);
    expect(hurt).toBeNull();
    expect(desks.on).toBe('own-9');
    expect(desks.all.find((x) => x.id === got.id)!.at.laptop!.boxes['small1']).toMatchObject({ market: 'SOL-PERP', hand: true });
    // Pressed again, also after the account has brought it back in another order: they have it.
    expect(taken(next, shared, kinds)).toEqual({ id: got.id, name: 'Mornings 2', next: null });
  });
  it('works for somebody who never changed a desk', () => {
    const got = taken(null, shared, kinds);
    if ('no' in got) throw new Error(got.no);
    const { desks } = read(got.next, kinds);
    expect(desks.on).toBe(got.id);
    expect(desks.links).toEqual({ 2: 'ETH-PERP' });
    expect(desks.all).toHaveLength(first().all.length + 1);
  });
  // Catches: the sixty-first, which the next reader drops without a word.
  it('says so when no more fit', () => {
    const many = { ...mine, all: [...mine.all, ...Array.from({ length: 60 }, (_, i) => ({ ...mine.all.at(-1)!, id: `own-x${i}` }))] };
    expect(taken(written(many), shared, kinds)).toHaveProperty('no');
  });
});
