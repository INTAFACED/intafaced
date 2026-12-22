import { describe, expect, it } from 'vitest';
import type { ChartTag, TagKind } from './chart-tags';
import { RANK } from './tag-rows';
import { sceneOf, type SceneRoom, type SceneText } from './tag-scene';

const text: SceneText = {
  measure: (words) => words.length * 6,
  full: (tag) => `${tag.price}.0`,
  brief: (tag) => tag.price,
  count: (tags) => `${tags.length} ${tags[0]!.kind}s`,
  more: (count) => `${count} more`,
};
const tag = (kind: TagKind, price: number, id: string = kind): ChartTag => ({
  id,
  kind,
  tone: kind === 'buy' || kind === 'target' ? 'up' : kind === 'sell' || kind === 'stop' ? 'down' : 'quiet',
  rank: kind === 'buy' || kind === 'sell' ? RANK.order : kind === 'line' ? RANK.line : RANK[kind],
  at: price,
  price: String(price),
  role: kind,
  words: kind,
  name: kind,
  solid: kind === 'entry',
  drawn: false,
});
const yOf = (price: number) => 1000 - price;
const room = (more: Partial<SceneRoom> = {}): SceneRoom => ({
  wide: 655,
  plot: 575,
  top: 44,
  height: 440,
  tier: 4,
  newestEnd: 500,
  taken: { above: [], below: [], bar: null },
  ...more,
});
const scene = (tags: ChartTag[], more: Partial<SceneRoom> = {}, last: { y: number; clock: boolean } | null = null) =>
  sceneOf(tags, yOf, room(more), last, text, new Set());
const seen = (tags: ChartTag[], more: Partial<SceneRoom> = {}) =>
  scene(tags, more).items.map(({ at, arrow, words, price }) => [at, arrow, words, price].filter(Boolean).join(' '));

describe('where a chart says its orders and exits', () => {
  // Catches: a column of tags wide enough to lie on the newest candle, or one that ends at different places for two orders; every width is measured, so nothing else knows.
  it('every price in view ends in one column 7 from the edge and starts past the newest candle', () => {
    const { items, levels } = scene([tag('buy', 700), tag('stop', 650), tag('sell', 900)]);
    expect(new Set(items.map(({ left, wide }) => left + wide))).toEqual(new Set([648]));
    expect(new Set(items.map(({ left }) => left)).size).toBe(1);
    expect(items[0]!.left).toBeGreaterThan(500 + 12);
    for (const level of levels) expect(level.end).toBeGreaterThanOrEqual(503);
  });

  // Catches: a price beyond the view drawn as if it were a level in it, or with its arrow the wrong way.
  it('a price beyond the view gets an arrow at the edge it lies past, and no level', () => {
    const { items, levels } = scene([tag('sell', 990), tag('stop', 100)]);
    expect(items.map(({ at, arrow, words }) => [at, arrow, words])).toEqual([
      ['above', '↑', 'sell'],
      ['below', '↓', 'stop'],
    ]);
    expect(levels).toEqual([]);
    expect(items[0]!.y).toBe(53);
    expect(items[1]!.y).toBe(428);
  });

  // Catches: the drawing bar over the tag of an order above the view, or that tag moved when the bar stands beside it.
  it('tags above the view step under the drawing bar only where it stands over them', () => {
    const yOfTag = (left: number) =>
      scene([tag('sell', 990)], { taken: { above: [], below: [], bar: { left, right: 560, bottom: 66 } } }).items[0]!.y;
    expect(yOfTag(300)).toBe(79);
    expect(scene([tag('sell', 990)], { taken: { above: [], below: [], bar: { left: 100, right: 300, bottom: 66 } } }).items[0]!.y).toBe(53);
  });
});

describe('an alert near the top of the chart', () => {
  const guest = (y: number) => ({ id: 'alert', price: '970.0', words: '≥', y, held: false });
  const spot = (y: number) => sceneOf([], yOf, room(), null, text, new Set(), [guest(y)]);

  // Catches: an alert whose level lies under the chart's keys losing its tag, so a trader sees a line without its rule or no alert at all.
  it('keeps its tag under the keys while its line stays at its own price', () => {
    expect(spot(12).guests.get('alert')!.y).toBe(53);
    expect(spot(12).levels.map(({ y, row }) => [y, row?.y])).toEqual([[12, 53]]);
    expect(spot(-1).guests.size).toBe(0);
  });
});

describe('a crowded chart', () => {
  // Catches: the count of the orders that found no row drawn over the tag of the lowest one that did, because nothing below the view had kept room for it.
  it('the count of the orders without a row stands clear of every tag in view', () => {
    const crowd = Array.from({ length: 24 }, (_, n) => tag(n % 2 ? 'buy' : 'sell', 960 - n * 17, `order-${n}`));
    const { items } = scene(
      [...crowd, tag('liquidation', 562), tag('stop', 580), tag('entry', 600), tag('target', 950)],
      {},
      { y: 260, clock: true },
    );
    const rows = items.map(({ y }) => y).sort((a, b) => a - b);
    for (const [n, y] of rows.entries()) if (n > 0) expect(y - rows[n - 1]!).toBeGreaterThanOrEqual(18);
  });
});

describe('a small chart', () => {
  const POSITION = [tag('entry', 700), tag('liquidation', 100), tag('target', 800), tag('buy', 650)];

  // Catches: a stop outside a small chart's view left out while its entry is named, so a trader sees no stop at all.
  it('with room for one tag it names the stop, off view too, and counts the rest', () => {
    expect(seen([...POSITION, tag('stop', 690)], { tier: 1 })).toEqual(['view stop 690', 'more 4 more']);
    expect(seen([...POSITION, tag('stop', 200)], { tier: 1 })).toEqual(['below ↓ stop 200', 'more 4 more']);
    expect(seen([...POSITION, tag('stop', 990)], { tier: 1 })).toEqual(['above ↑ stop 990', 'more 4 more']);
  });

  // Catches: a small chart with no stop that shows the far liquidation before the entry it can draw.
  it('without a stop it names what protects the position and is in view, or else the nearest protection outside it', () => {
    expect(seen(POSITION, { tier: 1 })).toEqual(['view entry 700', 'more 3 more']);
    expect(seen([tag('liquidation', 100), tag('buy', 650)], { tier: 1 })).toEqual(['below ↓ liquidation 100', 'more 1 more']);
    expect(seen([tag('buy', 650)], { tier: 1 })).toEqual(['view buy 650']);
  });

  // Catches: the smallest chart hiding that an order exists, or an order beyond its view drawn as a level inside it.
  it('the smallest one draws a tick for every price, pointing out of the view for those beyond it, and names none', () => {
    const { items, edges, levels } = scene([...POSITION, tag('stop', 1200)], { tier: 0, top: 0 });
    expect(edges.map(({ y, beyond }) => [y, beyond])).toEqual([
      [300, null],
      [200, null],
      [350, null],
      [0, 'above'],
      [440, 'below'],
    ]);
    expect(levels).toEqual([]);
    expect(items).toHaveLength(1);
    expect(items[0]!.tags.map((one) => one.kind)).toEqual(['stop', 'target', 'entry', 'buy', 'liquidation']);
  });
});

describe('a price being dragged', () => {
  // Catches: the draft drawn at a tidy row instead of under the hand, or the old tag of the same order still standing beside it.
  it('stands at the pointer’s own price in place of its order’s tag', () => {
    const draft = { id: 'stop', words: 'Draft', price: '655.0', y: 345 };
    const { items } = sceneOf([tag('stop', 650), tag('buy', 700)], yOf, room(), null, text, new Set(), [], draft);
    expect(items.filter((item) => item.tags.some((one) => one.kind === 'stop')).map(({ at, words, y }) => [at, words, y])).toEqual([
      ['draft', 'Draft', 345],
    ]);
  });
});
