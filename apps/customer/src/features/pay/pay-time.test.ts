import { describe, expect, it } from 'vitest';
import { payTimeText } from './components';

const NOW = Date.parse('2026-10-18T04:00:00Z');

describe('payTimeText', () => {
  it('an unreadable time is not formatted into a made-up one', () => {
    expect(payTimeText('yesterday', 'en', NOW)).toBeNull();
  });
});
