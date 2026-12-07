// @vitest-environment happy-dom
// The desk's keys a person can change (issue 12966): every desk key goes through one matcher, by `code`; a changed key
// replaces its default; a key held by another action is refused by that action's name, never swapped; switched off, no
// desk key acts; and the writes keep every other setting.
import { afterEach, describe, expect, it } from 'vitest';
import { savePreferences } from '../../../shared/preferences';
import { withDefaultKeys, withDeskKey } from './desk-keys';

afterEach(() => {
  savePreferences({ deskKeys: true });
  document.body.replaceChildren();
});

describe('the writes and the names', () => {
  it('withDeskKey sets, clears and forgets one key, every other setting kept; withDefaultKeys forgets them all', () => {
    const start = { orders: { perpetual: { timeInForce: 'GTC' } } } as const;
    const set = withDeskKey(start, 'buyMarket', { code: 'KeyV', shift: false, alt: false });
    expect(set).toEqual({ ...start, keys: { bound: { buyMarket: { code: 'KeyV', shift: false, alt: false } } } });
    const cleared = withDeskKey(set, 'flatten', null);
    expect(cleared.keys?.bound).toEqual({ buyMarket: { code: 'KeyV', shift: false, alt: false }, flatten: null });
    expect(withDeskKey(withDeskKey(cleared, 'flatten', undefined), 'buyMarket', undefined)).toEqual(start);
    expect(withDefaultKeys(cleared)).toEqual(start);
  });
});
