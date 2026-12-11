/**
 * Unit card — MM seed health surface
 * 1. Promise: /health shows kill-switch + named-market arm, never invents markets
 * 2. Break: enabled true with empty targets reads as live seeding
 * 3. Done bar: jobs_off / no_targets / armed; armed ≡ mmSeedJobsArmed
 * 4. Class N
 * 5. Paths: svc-trade/src/mm
 * 6. RED: enabled+0 targets → armed false, reason no_targets
 * 7. Collision: none vs #1830 svc-ws
 */

import { describe, expect, it } from 'vitest';
import { presentMmSeedHealth } from './seed-health.js';

describe('presentMmSeedHealth', () => {
  it('says whether the operator configuration is read each tick, apart from the environment arm (J-cex-spot-20 #5)', () => {
    expect(presentMmSeedHealth({ enabled: false, targetCount: 0, operatorTick: true })).toMatchObject({
      armed: false,
      operatorConfig: 'read_each_tick',
    });
    expect(presentMmSeedHealth({ enabled: false, targetCount: 0, operatorTick: false }).operatorConfig).toBe('off');
    expect(presentMmSeedHealth({ enabled: false, targetCount: 0 })).not.toHaveProperty('operatorConfig');
  });
});
