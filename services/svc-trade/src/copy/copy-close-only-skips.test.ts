import { describe, expect, it } from 'vitest';
import { TradeError } from '../spot/types.js';
import { UserVenueDoorError } from '../venue/user-venue-door.js';
import { copySkipReasonFor } from './skip-log.js';








describe('the skip log (CB-copy-11)', () => {




  it('maps each documented refusal to its reason id', () => {
    expect(copySkipReasonFor(new TradeError('x', 'trade.copy_slippage_exceeded' as never))).toBe('copy_slippage_exceeded');
    expect(copySkipReasonFor(new Error('x'))).toBe('refused');
    expect(copySkipReasonFor(new UserVenueDoorError('x', 'trade.daily_loss_unreadable', 422))).toBe('risk_control');
    expect(copySkipReasonFor(new UserVenueDoorError('x', 'trade.daily_loss_limit_reached', 422))).toBe('risk_control');
  });

});

