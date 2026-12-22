import { describe, expect, it } from 'vitest';
import { RANK, beyondRow, packTags, type Level, type Rank } from './tag-rows';

const level = (id: string, y: number, rank: Rank = RANK.order, like = id.replace(/\d+$/, '')): Level => ({ id, y, rank, like });
const names = (rows: readonly { levels: readonly Level[] }[]) => rows.map((row) => row.levels.map((one) => one.id).join('+'));

describe('order tags beside the last price', () => {
  // Catches: a tag moved off its own price though nothing stands near it, or the clock's 16 pixels forgotten under the last price; both draw a tidy column that lies.
  it('a tag with room stands at its own price, and one just under the last price starts below its clock', () => {
    const last = { y: 200, clock: true };
    expect(packTags([level('sell1', 120), level('buy1', 300)], { top: 0, bottom: 400, last }).rows.map((row) => row.y)).toEqual([120, 300]);
    expect(packTags([level('buy1', 206)], { top: 0, bottom: 400, last }).rows[0]!.y).toBe(238);
    expect(packTags([level('buy1', 206)], { top: 0, bottom: 400, last: { ...last, clock: false } }).rows[0]!.y).toBe(224);
    expect(packTags([level('sell1', 195)], { top: 0, bottom: 400, last }).rows[0]!.y).toBe(176);
  });

  // Catches: a stop folded into a count while limit orders keep their own rows; only the ranks say which one a trader must see.
  it('when the rows run out the limit orders become a count, and the stop, entry and target keep their own tags', () => {
    const orders = Array.from({ length: 9 }, (_, n) => level(`buy${n}`, 210 + n * 4));
    const { rows } = packTags(
      [...orders, level('stop', 214, RANK.stop), level('entry', 218, RANK.entry), level('target', 222, RANK.target)],
      { top: 0, bottom: 330, last: { y: 200, clock: true } },
    );
    expect(names(rows)).toEqual(expect.arrayContaining(['stop', 'entry', 'target']));
    expect(rows.length).toBeLessThanOrEqual(5);
  });

  // Catches: a small chart that shows a passing limit order and counts the stop with the rest.
  it('a chart with room for one tag gives it to the stop and counts the others', () => {
    const { rows, rest } = packTags([level('buy1', 100), level('entry', 120, RANK.entry), level('stop', 300, RANK.stop)], {
      top: 0,
      bottom: 400,
      last: null,
      most: 1,
    });
    expect(names(rows)).toEqual(['stop']);
    expect(rest.map((one) => one.id)).toEqual(['buy1', 'entry']);
  });
});

describe('tags of prices beyond the view', () => {
  const tag = (id: string, wide = 100, protects = false) => ({ id, wide, protects });
  const room = { left: 0, right: 500 };

  // Catches: the nearest price furthest from the scale, or tags on each other; the row is only numbers.
  it('the nearest price stands nearest the scale, six pixels between two', () => {
    expect(beyondRow([tag('near'), tag('far')], room, [], 60)).toEqual({
      shown: [
        { id: 'near', right: 500 },
        { id: 'far', right: 394 },
      ],
      more: null,
    });
  });

  // Catches: a tag painted over the Volume line or the library's mark; the boxes come from the page.
  it('a tag steps past what already stands in the row', () => {
    expect(beyondRow([tag('near')], room, [{ left: 420, right: 460 }], 60).shown).toEqual([{ id: 'near', right: 414 }]);
  });

  // Catches: a stop beyond the view dropped into "3 more" because a limit order lies nearer.
  it('with no room for all, the protective price stays and the rest are counted, those already out included', () => {
    const row = beyondRow([tag('buy1', 200), tag('buy2', 200), tag('stop', 200, true)], { left: 0, right: 300 }, [], 60, 2);
    expect(row.shown.map((one) => one.id)).toEqual(['stop']);
    expect(row.more).toEqual({ count: 4, right: 94 });
  });
});
