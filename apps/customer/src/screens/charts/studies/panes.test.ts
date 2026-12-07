import { describe, expect, it } from 'vitest';
import { addStudy, EMPTY_STORE, isStudyStore, panesOf, PANE_SIZE_MAX, PANE_SIZE_MIN, toggleCollapsed } from './model';

const withPanes = () => addStudy(addStudy(addStudy(EMPTY_STORE, 'rsi'), 'macd'), 'sma');

describe('indicator panes', () => {
  it('a stored layout is kept when it has the shape; a store saved before panes reads; a bad layout falls back, the studies kept', () => {
    const store = toggleCollapsed(withPanes(), 'rsi-1');
    const saved = JSON.parse(JSON.stringify(store));
    expect(isStudyStore(saved)).toBe(true);
    expect(panesOf(saved).collapsed).toEqual(['rsi-1']);
    expect(isStudyStore({ ...store, panes: undefined })).toBe(true);
    const bad = { ...store, panes: { onMain: 'rsi-1', collapsed: [], sizes: {} } } as unknown as typeof store;
    expect(isStudyStore(bad)).toBe(true);
    expect(panesOf(bad)).toEqual({ onMain: [], collapsed: [], sizes: {}, maximised: null });
    expect(bad.studies).toHaveLength(3);
    // A stored size out of bounds is held to them when read.
    expect(
      panesOf({ ...store, panes: { onMain: [], collapsed: [], sizes: { 'rsi-1': -2, 'macd-1': 99 }, maximised: null } }).sizes,
    ).toEqual({
      'rsi-1': PANE_SIZE_MIN,
      'macd-1': PANE_SIZE_MAX,
    });
  });
});
