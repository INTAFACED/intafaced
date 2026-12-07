import { describe, expect, it } from 'vitest';
import { allowedActions, copyingSwitch, isCloseOnly, stateWord, type Follow } from './FollowDetail';

const follow = (relationshipState: string) =>
  ({ relationshipState, sessionKeyGranted: true, sessionKeyRevoked: false, permittedMarkets: ['BTC/USDT'] }) as Follow;

describe('a close-only follow (CB-copy-09)', () => {
  it('reads Stopping, cannot be paused, resumed or stopped again, and can still be left or closed out', () => {
    const closeOnly = follow('CLOSE_ONLY');
    expect(stateWord('CLOSE_ONLY')).toBe('Stopping');
    expect(isCloseOnly(closeOnly)).toBe(true);
    expect(isCloseOnly(follow('ACTIVE'))).toBe(false);
    expect(allowedActions(closeOnly)).toEqual({
      pause: 'Only an active follow can be paused',
      resume: 'Only a paused follow can be resumed',
      stop: 'This follow has already stopped',
      detach: null,
      flatten: null,
    });
    // The permission stays so the leader's closes can still be copied.
    expect(copyingSwitch(closeOnly)).toEqual({ on: true, blocked: null });
  });
});
