import { describe, expect, it } from 'vitest';
import { collateralRefusal, futuresRefusal } from './refusals';

describe('a margin class the venue does not take (J-derivatives-02 #4)', () => {
  it('names the venue the service names, and keeps the code and the cash rule', () => {
    const r = collateralRefusal('TEST venue');
    expect(r.code).toBe('trade.unsupported_collateral_class');
    expect(r.title).toBe('Only cash can be posted as margin');
    expect(r.body).toContain('TEST venue does not take');
    expect(r.retryable).toBe(false);
  });
  it('without a venue from the service, names none rather than guess one', () => {
    expect(collateralRefusal(undefined)).toEqual(futuresRefusal({ code: 'trade.unsupported_collateral_class' }));
  });
});
