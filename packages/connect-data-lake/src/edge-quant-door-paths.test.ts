import { describe, expect, it } from 'vitest';
import { describeQuantHonestyMount } from './quant-honesty-mount.js';
import { describeQuantSurfaceRefuse } from './quant-surface-refuse.js';

describe('quant honesty mount and surface refuse alignment (D45)', () => {
  it('describeQuantHonestyMount and describeQuantSurfaceRefuse share composite gate wiring', () => {
    const mount = describeQuantHonestyMount();
    const refuse = describeQuantSurfaceRefuse();
    expect(mount.compositeGateWired).toBe(true);
    expect(refuse.compositeGateWired).toBe(true);
    expect(mount.inventsFraming).toBe(false);
    expect(refuse.inventsFraming).toBe(false);
  });
});
