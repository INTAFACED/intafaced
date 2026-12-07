import { describe, expect, it } from 'vitest';
import { badgeText } from './use-notifications';

describe('the bell badge (HM-notifications-01)', () => {
  it('shows the exact count while the owner has set no cap, never an invented one', () => {
    expect(badgeText(250, null)).toBe('250');
  });
});
