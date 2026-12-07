import { describe, expect, it } from 'vitest';
import { withHidden } from './tiles';

describe('Home tiles (HM-widgets-01)', () => {
  it('keeps ids it does not know when it changes the record', () => {
    const layout = { order: ['future-tile'], hidden: ['future-tile'] };
    expect(withHidden(layout, 'markets', true)).toEqual({ order: ['future-tile'], hidden: ['future-tile', 'markets'] });
  });
});
