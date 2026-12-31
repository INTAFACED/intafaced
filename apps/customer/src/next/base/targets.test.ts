import { describe, expect, it } from 'vitest';
import { partsOf, sharesWrong, aimsOf } from '../live/orders/targets';
import { aimOf, evenly, fieldsOf, leftOver, leftWords, nearestAt, single, standingAims, withOneMore, withoutOne } from './targets.ts';
import { cmp } from './dec.ts';

const tick = () => '0.5';
describe('several targets, as a screen begins and reads them', () => {
  it('share the trade in whole percents that come to 100', () => {
    expect([2, 3, 4, 5].map((many) => evenly(many).join())).toEqual(['50,50', '34,33,33', '25,25,25,25', '20,20,20,20,20']);
  });
  it('begin past the furthest, by as much as the nearest is away, on either side', () => {
    const one = [{ at: '104', percent: '100' }];
    const two = withOneMore(one, 'long', '100', tick);
    expect(two).toEqual([
      { at: '104', percent: '50' },
      { at: '108', percent: '50' },
    ]);
    expect(withOneMore(two, 'long', '100', tick).at(-1)).toEqual({ at: '112', percent: '33' });
    expect(withOneMore([{ at: '96', percent: '100' }], 'short', '100', tick)[1]?.at).toBe('92');
    expect(
      nearestAt('short', [
        { at: '92', percent: '50' },
        { at: '96', percent: '50' },
      ]),
    ).toBe('96');
  });
  // Catches: a target added back at the price of the last one, so that Review stays off (#21479). Counted from how many stand, it hit one of them.
  it('begin at a price where none stands, whichever was taken off', () => {
    const after = (side: 'long' | 'short', prices: readonly string[], gone: number) =>
      withOneMore(
        withoutOne(
          prices.map((at, i) => ({ at, percent: evenly(prices.length)[i]! })),
          gone,
        ),
        side,
        '100',
        tick,
      ).map((one) => one.at);
    expect(after('long', ['104', '108', '112'], 1)).toEqual(['104', '112', '116']);
    expect(after('short', ['96', '92', '88'], 1)).toEqual(['96', '88', '84']);
    expect(after('long', ['104', '108', '112'], 0)).toEqual(['108', '112', '120']);
    // As typed, the furthest first.
    expect(after('long', ['112', '108', '104'], 1)).toEqual(['112', '104', '116']);
    // Nearer to the start than half a step of the market.
    expect(after('long', ['100.2', '101', '102'], 1)).toEqual(['100.2', '102', '102.5']);
    expect(after('short', ['99.8', '99', '98'], 1)).toEqual(['99.8', '98', '97.5']);
    // A short has no room left below: the field waits for a price.
    expect(after('short', ['60', '40', '20'], 1)).toEqual(['60', '20', '']);
  });
  it('are one again when the others go, and keep the shares somebody chose', () => {
    const two = [
      { at: '104', percent: '50' },
      { at: '108', percent: '50' },
    ];
    expect(single(withoutOne(two, 0))).toBe('108');
    const chosen = [{ at: '104', percent: '30' }, two[1]!];
    expect(withoutOne(chosen, 1)).toEqual([chosen[0]]);
    expect(single(withoutOne(chosen, 1))).toBeNull();
    expect(leftOver(chosen)).toBe('20');
  });
  // Catches: a third of a trade read as 33.33% and sent back as another size than the one that stands.
  it('keep the exact part of those that stand', () => {
    const guards = ['1', '2'].map((covers, i) => ({
      orderId: String(i),
      kind: 'target' as const,
      trigger: String(104 + i),
      covers,
      state: 'armed' as const,
      rests: 'exchange' as const,
    }));
    const aims = standingAims('3', guards)!;
    const fields = fieldsOf(aims);
    expect(fields.map((one) => one.percent)).toEqual(['33.33', '66.67']);
    // Catches: "5%" beside a target that closes half.
    expect(
      fieldsOf([
        { at: '104', share: '0.5' },
        { at: '108', share: '0.2' },
        { at: '112', share: '0.3' },
      ]).map((one) => one.percent),
    ).toEqual(['50', '20', '30']);
    expect(fields.map(aimOf)).toEqual(aims);
    // Catches: 49.99 and 50.01 for somebody who asked for halves (seen on the beta, 31 December). The exact part stays with the field.
    const halves = standingAims('0.4875', [
      { ...guards[0]!, covers: '0.2437' },
      { ...guards[1]!, covers: '0.2438' },
    ])!;
    expect(fieldsOf(halves).map((one) => one.percent)).toEqual(['50', '50']);
    expect(fieldsOf(halves).map(aimOf)).toEqual(halves);
    expect(fieldsOf([{ at: '104', share: '0.0002' }]).map((one) => one.percent)).toEqual(['0.02']);
    expect(standingAims('3', [{ ...guards[0]!, covers: '3' }])).toBeUndefined();
  });
  // Catches: one size step without a target after one was added back with the share it was given, seen on the beta, 31 December.
  it('one more takes all that the others leave, to the last size step, wherever it stands and whichever went', () => {
    const lot = '0.00001';
    for (const size of ['0.05869', '0.0101', '0.00007', '1.23457', '777.77777'])
      for (const many of [3, 5]) {
        const parts = partsOf(
          evenly(many).map((percent, i) => aimOf({ at: String(104 + 4 * i), percent })),
          size,
          lot,
        );
        const guards = parts.map((covers, i) => ({
          orderId: String(i),
          kind: 'target' as const,
          trigger: String(104 + 4 * i),
          covers,
          state: 'armed' as const,
          rests: 'exchange' as const,
        }));
        for (const gone of guards) {
          if (gone.covers === '0') continue;
          const stay = guards.filter((one) => one !== gone && one.covers !== '0'),
            fields = withOneMore(fieldsOf(standingAims(size, stay)!), 'long', '100', tick).map((one, i) =>
              i === stay.length ? { ...one, at: gone.trigger } : one,
            ),
            aims = aimsOf({ target: 'none', targets: fields.map(aimOf), side: 'long' });
          expect(sharesWrong(aims, true)).toBeNull();
          expect(partsOf(aims, size, lot)).toEqual(parts.filter((one) => one !== '0'));
          expect(cmp(leftOver(fields), '0')).not.toBe(1);
          // Nothing is left, so another one begins without a share.
          expect(withOneMore(fields, 'long', '100', tick).at(-1)).toEqual({ at: expect.any(String), percent: '' });
        }
      }
  });
  it('a share left out on purpose stays without a target, and a little of it never reads as nothing', () => {
    const chosen = [
      { at: '104', percent: '30' },
      { at: '108', percent: '50' },
    ];
    expect(partsOf(chosen.map(aimOf), '1', '0.00001')).toEqual(['0.3', '0.5']);
    expect(leftWords(leftOver(chosen))).toBe('20%');
    expect(['0.0027', '0.005', '0', '-1'].map(leftWords)).toEqual(['Less than 0.01%', '0.01%', null, null]);
    // The share it was given goes when its percent is typed over: then what was typed counts.
    expect(withOneMore(chosen, 'long', '100', tick).at(-1)).toEqual({ at: '112', percent: '20', share: '0.2' });
  });
});
