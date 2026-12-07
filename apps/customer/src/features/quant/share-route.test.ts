import { describe, expect, it } from 'vitest';
import { findRoom } from '../../app/navigation';
import { shareToken } from './SharedResultRoute';

// AL-report-03: a share link's address is a public room of its own, so a signed-out reader lands on the shared result.
describe('the share link route', () => {
  it('is a public room for one token', () => {
    expect(findRoom('/quant/share/abc123')).toMatchObject({ path: '/quant/share/:token', area: 'public' });
    expect(shareToken('/quant/share/abc123')).toBe('abc123');
  });
});
