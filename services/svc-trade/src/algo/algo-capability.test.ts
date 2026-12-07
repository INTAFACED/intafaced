/**
 * Unit card — algo capability note
 * 1. Promise: bots can see create vs jobs OFF; icebergs out
 * 2. Break: omitted jobsEnabled reads as live scheduler
 * 3. Done bar: jobsDefault false; jobsEnabled only when explicitly true
 * 4. Class N
 * 5. Paths: svc-trade/src/algo
 * 6. RED: {} → jobsEnabled false
 * 7. Collision: none — live host wire is algo-env-passthrough.test.ts
 */

import { describe, expect, it } from 'vitest';
import { presentAlgoCapabilityNote } from './algo-capability.js';

describe('presentAlgoCapabilityNote', () => {
  it('createEnabled false is reported — kill-switch is not hidden', () => {
    expect(presentAlgoCapabilityNote({ createEnabled: false }).createEnabled).toBe(false);
  });
});
