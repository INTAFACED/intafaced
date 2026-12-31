import { describe, expect, it } from 'vitest';
import { aimOf, evenly, fieldsOf, leftOver, nearestAt, single, standingAims, withOneMore, withoutOne } from './targets.ts';

const tick = () => '0.5';
describe('several targets, as a screen begins and reads them', () => {
  it('share the trade in whole percents that come to 100', () => {
    expect([2, 3, 4, 5].map((many) => evenly(many).join())).toEqual(['50,50', '34,33,33', '25,25,25,25', '20,20,20,20,20']);
  });
  it('begin as much further as the first is away, on either side', () => {
    const one = [{ at: '104', percent: '100' }];
    const two = withOneMore(one, '100', tick);
    expect(two).toEqual([
      { at: '104', percent: '50' },
      { at: '108', percent: '50' },
    ]);
    expect(withOneMore(two, '100', tick).at(-1)).toEqual({ at: '112', percent: '33' });
    expect(withOneMore([{ at: '96', percent: '100' }], '100', tick)[1]?.at).toBe('92');
    expect(
      nearestAt('short', [
        { at: '92', percent: '50' },
        { at: '96', percent: '50' },
      ]),
    ).toBe('96');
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
});
