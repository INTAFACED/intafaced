import { describe, expect, it } from 'vitest';
import {
  DESK_CHART_PANELS_MAX,
  DESK_KEY_ACTIONS,
  DESK_KEY_DEFAULTS,
  boundKey,
  deskKeyHolder,
  deskKeyRefusal,
  deskSettingsValueSchema,
  type DeskKeyAction,
  type DeskKeyRefusal,
} from './desk-settings-preferences.js';

const key = (code: string, shift = false, alt = false) => ({ code, shift, alt });

describe('the desk keys a person can change', () => {
  it('starts every action on its key today, each one it may take and held by it alone', () => {
    expect(DESK_KEY_DEFAULTS).toEqual({
      buyMarket: key('KeyB'),
      sellMarket: key('KeyS'),
      buyLimit: key('KeyB', true),
      sellLimit: key('KeyS', true),
      focusSize: key('KeyQ', true),
      flatten: key('KeyF'),
      settings: key('Comma'),
      previousLayout: key('ArrowLeft', false, true),
      nextLayout: key('ArrowRight', false, true),
      newLayout: key('KeyN', false, true),
    });
    for (const action of DESK_KEY_ACTIONS) {
      expect(deskKeyRefusal(action, DESK_KEY_DEFAULTS[action])).toBeNull();
      expect(deskKeyHolder(undefined, action, DESK_KEY_DEFAULTS[action])).toBeNull();
      expect(boundKey(undefined, action)).toEqual(DESK_KEY_DEFAULTS[action]);
    }
  });

  it("reads an action's key: the person's own, none when cleared, else the default", () => {
    const keys = { bound: { buyMarket: key('KeyJ'), sellLimit: null } };
    expect(boundKey(keys, 'buyMarket')).toEqual(key('KeyJ'));
    expect(boundKey(keys, 'sellLimit')).toBeNull();
    expect(boundKey(keys, 'flatten')).toEqual(key('KeyF'));
  });

  it('names why an action cannot take a key', () => {
    const cases: [DeskKeyAction, ReturnType<typeof key>, DeskKeyRefusal | null][] = [
      ['buyMarket', key('Tab'), 'key_kept'],
      ['buyMarket', key('Slash', true), 'key_kept'],
      ['flatten', key('Equal', true), 'key_kept'],
      ['settings', key('F12'), 'key_kept'],
      ['focusSize', key('PageDown', true), 'key_kept'],
      ['sellMarket', key('KeyX', false, true), 'alt_refused'],
      ['nextLayout', key('ArrowDown', true), 'alt_needed'],
      ['newLayout', key('Digit8', false, true), 'key_kept'],
      ['newLayout', key('KeyF', false, true), 'key_kept'],
      ['previousLayout', key('Tab', false, true), 'key_kept'],
      ['buyMarket', key('Digit1'), null],
      ['newLayout', key('Digit9', false, true), null],
      ['nextLayout', key('PageDown', true, true), null],
    ];
    for (const [action, bound, why] of cases) {
      expect(deskKeyRefusal(action, bound)).toBe(why);
      expect(deskSettingsValueSchema.safeParse({ keys: { bound: { [action]: bound } } }).success).toBe(why === null);
    }
  });

  it('names the action that holds a key, defaults included, and frees it once that action is cleared', () => {
    expect(deskKeyHolder(undefined, 'buyMarket', key('KeyS'))).toBe('sellMarket');
    expect(deskKeyHolder({ bound: { flatten: key('KeyJ') } }, 'buyMarket', key('KeyJ'))).toBe('flatten');
    expect(deskKeyHolder({ bound: { sellMarket: null } }, 'buyMarket', key('KeyS'))).toBeNull();
    expect(deskKeyHolder(undefined, 'buyMarket', key('KeyS', true))).toBe('sellLimit');
    expect(deskKeyHolder(undefined, 'buyMarket', key('KeyS', false, true))).toBeNull();
  });

  it(`keeps at most ${DESK_CHART_PANELS_MAX} charts' own settings`, () => {
    const panels = (count: number) => Object.fromEntries(Array.from({ length: count }, (_, n) => [`chart-${n}`, {}]));
    expect(deskSettingsValueSchema.safeParse({ chart: { panels: panels(DESK_CHART_PANELS_MAX) } }).success).toBe(true);
    expect(deskSettingsValueSchema.safeParse({ chart: { panels: panels(DESK_CHART_PANELS_MAX + 1) } }).success).toBe(false);
  });

  it('keeps the chart’s option-orders switch and still refuses a key it does not know', () => {
    expect(deskSettingsValueSchema.safeParse({ chart: { optionOrders: false } }).success).toBe(true);
    expect(deskSettingsValueSchema.safeParse({ chart: { optionOrders: 'no' } }).success).toBe(false);
    expect(deskSettingsValueSchema.safeParse({ chart: { optionLines: false } }).success).toBe(false);
  });
});
