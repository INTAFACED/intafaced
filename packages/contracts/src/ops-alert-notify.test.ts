import { describe, expect, it } from 'vitest';
import { opsAlertRouteTreeSchema } from './ops-alert-notify.js';

describe('ops alert notify shapes', () => {
  it('does not accept a route tree with no default contact', () => {
    expect(
      opsAlertRouteTreeSchema.safeParse({
        version: 1,
        defaultContactId: '',
        timing: { groupBy: null, groupWaitSeconds: null, groupIntervalSeconds: null, repeatSeconds: null, flapSeconds: null },
        mute: null,
        active: null,
        policies: [],
        actor: 'op',
        reason: 'saved',
        updatedAt: '2026-10-23T00:00:00.000Z',
      }).success,
    ).toBe(false);
  });
});
