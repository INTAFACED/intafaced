// The perp desk chart's comparisons and drawings, kept per market in the account's desk settings record: what the desk
// writes is what the account's door accepts, and reading it back gives the same comparisons and drawings.
import { describe, expect, it } from 'vitest';
import { DESK_SETTINGS_NAMESPACE, deskSettingsValueSchema } from '@intafaced/contracts/desk-settings-preferences';
import { deskSettingsPreferenceSchema } from '@intafaced/contracts/desk-settings-preferences';
import { EMPTY_DOC, type DrawingDoc } from '../../charts/drawings/model';
import { comparisonsOf, drawingsOf, withComparisons, withDrawings } from './desk-chart-record';

/** Through the wire and the door's own check, as a second device reads it. */
const stored = (value: unknown) => {
  const parsed = deskSettingsPreferenceSchema.parse(JSON.parse(JSON.stringify({ namespace: DESK_SETTINGS_NAMESPACE, version: 4, value })));
  return parsed.value!;
};

const DOC: DrawingDoc = {
  version: 1,
  drawings: [
    {
      id: 'd1',
      kind: 'trend',
      points: [
        { time: 1764576000, price: '60000.5' },
        { time: 1764579600, price: '60120' },
      ],
      tone: 'accent',
      locked: false,
      hidden: false,
      groupId: 'g1',
    },
    {
      id: 'd2',
      kind: 'text',
      points: [{ time: 1764576000, price: '59000' }],
      text: 'TEST note',
      size: 14,
      tone: 'text',
      locked: true,
      hidden: false,
    },
  ],
  groups: [{ id: 'g1', name: 'Range', hidden: false }],
  hiddenAll: false,
};

describe("the perp desk chart's saved comparisons", () => {
  it('round-trips through the account: added in order, read back the same on another device', () => {
    const value = withComparisons({}, 'BTC-PERP', ['ETH-PERP', 'SOL-PERP']);
    expect(comparisonsOf(stored(value), 'BTC-PERP')).toEqual(['ETH-PERP', 'SOL-PERP']);
    const removed = withComparisons(stored(value), 'BTC-PERP', ['SOL-PERP']);
    expect(comparisonsOf(stored(removed), 'BTC-PERP')).toEqual(['SOL-PERP']);
  });

  it("keeps each market's comparisons apart and leaves the record's other settings as they were", () => {
    const start = stored({ orders: { perpetual: { timeInForce: 'GTC' } }, chart: { interval: '4h', gridLines: false } });
    const both = stored(withComparisons(withComparisons(start, 'BTC-PERP', ['ETH-PERP']), 'ETH-PERP', ['BTC-PERP']));
    expect(comparisonsOf(both, 'BTC-PERP')).toEqual(['ETH-PERP']);
    expect(comparisonsOf(both, 'ETH-PERP')).toEqual(['BTC-PERP']);
    expect(both.orders).toEqual({ perpetual: { timeInForce: 'GTC' } });
    expect(both.chart?.interval).toBe('4h');
    expect(both.chart?.gridLines).toBe(false);
    // The last one removed drops the market's entry; a market never compared reads none.
    const cleared = stored(withComparisons(both, 'BTC-PERP', []));
    expect(cleared.chart?.compare).toEqual({ 'ETH-PERP': ['BTC-PERP'] });
    expect(comparisonsOf(cleared, 'SOL-PERP')).toEqual([]);
  });

  it('never writes the market compared with itself, or one market twice', () => {
    expect(comparisonsOf(stored(withComparisons({}, 'BTC-PERP', ['BTC-PERP', 'ETH-PERP', 'ETH-PERP'])), 'BTC-PERP')).toEqual(['ETH-PERP']);
    // The door refuses such a record from anywhere else.
    expect(deskSettingsValueSchema.safeParse({ chart: { compare: { 'BTC-PERP': ['BTC-PERP'] } } }).success).toBe(false);
    expect(deskSettingsValueSchema.safeParse({ chart: { compare: { 'BTC-PERP': ['ETH-PERP', 'ETH-PERP'] } } }).success).toBe(false);
  });
});

describe("the perp desk chart's saved drawings", () => {
  it('round-trips through the account: the drawings, their group and the hide-all switch, per market', () => {
    const value = stored(withDrawings({}, 'BTC-PERP', DOC));
    expect(drawingsOf(value, 'BTC-PERP')).toEqual(DOC);
    expect(drawingsOf(value, 'ETH-PERP')).toEqual(EMPTY_DOC);
    const hidden = stored(withDrawings(value, 'BTC-PERP', { ...DOC, hiddenAll: true }));
    expect(drawingsOf(hidden, 'BTC-PERP').hiddenAll).toBe(true);
  });

  it('drops the entry of a chart cleared of drawings', () => {
    const value = stored(withDrawings(withDrawings({}, 'BTC-PERP', DOC), 'BTC-PERP', EMPTY_DOC));
    expect(value.chart?.drawings).toEqual({});
  });

  it('is refused by the door with a field the chart does not keep', () => {
    const bad = { ...DOC, drawings: [{ ...DOC.drawings[0]!, colour: 'red' }] };
    expect(deskSettingsValueSchema.safeParse({ chart: { drawings: { 'BTC-PERP': bad } } }).success).toBe(false);
  });
});
