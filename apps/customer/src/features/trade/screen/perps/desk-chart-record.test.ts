// @vitest-environment happy-dom
// The perp desk chart's settings, comparisons and drawings, kept in the account's desk settings record: what the desk
// writes is what the account's door accepts, and reading it back gives the same settings, comparisons and drawings.
import { describe, expect, it } from 'vitest';
import { DESK_SETTINGS_NAMESPACE } from '@intafaced/contracts/desk-settings-preferences';
import { deskSettingsPreferenceSchema } from '@intafaced/contracts/desk-settings-preferences';
import { EMPTY_DOC, type DrawingDoc } from '../../../charts';
import { comparisonsOf, deskStudies, drawingsOf, studiesOf, withComparisons, withDrawings, withStudies } from './desk-chart-record';
import { DESK_CHART_PANELS_MAX } from '@intafaced/contracts/desk-settings-preferences';
import { EMPTY_STORE, FRESH_STORE, addStudy } from '../../../charts';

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

describe('each chart keeps its own indicators, comparisons and drawings (#12941)', () => {
  // Chart ids as the desk makes them (newChartId): the panel's id and the moment, in base 36.
  const A = 'chart-mipsxa00';
  const B = 'chart-2-mipt9s00';
  const sma = addStudy(deskStudies(EMPTY_STORE), 'sma');
  const rsi = addStudy(deskStudies(EMPTY_STORE), 'rsi');

  it('two charts of one market differ, through the account and back', () => {
    let value = stored(withStudies({}, sma, { id: A }));
    value = stored(withStudies(value, rsi, { id: B }));
    value = stored(withComparisons(value, 'BTC-PERP', ['ETH-PERP'], { id: A }));
    value = stored(withComparisons(value, 'BTC-PERP', ['SOL-PERP'], { id: B }));
    value = stored(withDrawings(value, 'BTC-PERP', DOC, { id: A }));
    expect(studiesOf(value, FRESH_STORE, A)).toEqual(sma);
    expect(studiesOf(value, FRESH_STORE, B)).toEqual(rsi);
    expect(comparisonsOf(value, 'BTC-PERP', A)).toEqual(['ETH-PERP']);
    expect(comparisonsOf(value, 'BTC-PERP', B)).toEqual(['SOL-PERP']);
    expect(drawingsOf(value, 'BTC-PERP', A)).toEqual(DOC);
    expect(drawingsOf(value, 'BTC-PERP', B)).toEqual(EMPTY_DOC);
    // The shared settings are untouched.
    expect(value.chart?.studies).toBeUndefined();
    expect(value.chart?.compare).toBeUndefined();
    expect(value.chart?.drawings).toBeUndefined();
  });

  it('a chart nobody changed shows what the desk shows today: the shared settings', () => {
    const today = stored(withDrawings(withComparisons(withStudies({}, sma), 'BTC-PERP', ['ETH-PERP']), 'BTC-PERP', DOC));
    for (const id of [null, A]) {
      expect(studiesOf(today, FRESH_STORE, id)).toEqual(studiesOf(today, FRESH_STORE));
      expect(comparisonsOf(today, 'BTC-PERP', id)).toEqual(['ETH-PERP']);
      expect(drawingsOf(today, 'BTC-PERP', id)).toEqual(DOC);
    }
    // And with nothing kept at all, this device's indicators, as before.
    expect(studiesOf({}, rsi, A)).toEqual(studiesOf({}, rsi));
  });

  it('keeps an emptied chart empty instead of falling back to the shared settings', () => {
    const today = stored(withDrawings(withComparisons({}, 'BTC-PERP', ['ETH-PERP']), 'BTC-PERP', DOC));
    const cleared = stored(withComparisons(withDrawings(today, 'BTC-PERP', EMPTY_DOC, { id: A }), 'BTC-PERP', [], { id: A }));
    expect(drawingsOf(cleared, 'BTC-PERP', A)).toEqual(EMPTY_DOC);
    expect(comparisonsOf(cleared, 'BTC-PERP', A)).toEqual([]);
    // The shared ones, and so every other chart, keep theirs.
    expect(drawingsOf(cleared, 'BTC-PERP')).toEqual(DOC);
    expect(comparisonsOf(cleared, 'BTC-PERP', B)).toEqual(['ETH-PERP']);
  });

  it('a write starts from the record as it is now, so another chart’s change made meanwhile stays', () => {
    const before = stored(withStudies({}, sma, { id: A }));
    const meanwhile = stored(withStudies(before, rsi, { id: B }));
    const after = stored(withComparisons(meanwhile, 'BTC-PERP', ['ETH-PERP'], { id: A }));
    expect(studiesOf(after, FRESH_STORE, B)).toEqual(rsi);
    expect(studiesOf(after, FRESH_STORE, A)).toEqual(sma);
  });

  it('over the cap, drops the charts no layout uses first, then the oldest, never the one written', () => {
    let value = {};
    const ids = Array.from({ length: DESK_CHART_PANELS_MAX }, (_, n) => `chart-${n}-${(1_000 + n).toString(36)}`);
    for (const id of ids) value = withComparisons(value, 'BTC-PERP', [], { id });
    const live = new Set(ids.slice(0, 10));
    const fresh = `chart-new-${(5_000).toString(36)}`;
    const full = stored(withComparisons(value, 'BTC-PERP', ['ETH-PERP'], { id: fresh, live }));
    const kept = Object.keys(full.chart?.panels ?? {});
    expect(kept).toHaveLength(DESK_CHART_PANELS_MAX);
    expect(kept).toContain(fresh);
    for (const id of live) expect(kept).toContain(id);
    // The oldest one no layout uses went.
    expect(kept).not.toContain(ids[10]);
  });
});
