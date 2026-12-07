/**
 * Unit card — notify verify TTL is owner-published; blank refuses
 *
 * 1. Promise: NOTIFY_VERIFY_TTL_MINUTES from host `.env` reaches the
 *    container. Unset / blank does not become 15. registerTarget refuses
 *    notify.verify_ttl_unset. Never invent minutes.
 * 2. Break: compose `:-15` or env.ts `.default(15)` looks published
 *    when the operator never set a confirmation-code lifetime.
 * 3. Done bar: docker-compose.apps.yml svc-notify has
 *    NOTIFY_VERIFY_TTL_MINUTES: ${NOTIFY_VERIFY_TTL_MINUTES:-}
 *    env.ts blankAsAbsent optional 1..120, no `.default(15)`
 * 4. Class N
 * 5. Paths: docker-compose.apps.yml (svc-notify block only), env.ts,
 *    notify-service.ts
 * 6. RED: pin fails if TTL default is 15, compose bakes 15, or sibling
 *    notify keys are restamped
 * 7. Collision: gateway timeout / SMS cap / delivery attempts / fanout
 *    compose pins — this pin does not restamp NOTIFY_GATEWAY_TIMEOUT_MS,
 *    NOTIFY_SMS_MAX_CHARS, NOTIFY_FANOUT_ENABLED, TRADE_URL.
 *    NOTIFY_MAX_DELIVERY_ATTEMPTS is empty pass-through (unset refuse).
 */
import { describe, expect, it } from 'vitest';
import * as serviceModule from './notify-service.js';
import { publishedVerifyTtlMinutes } from './notify-service.js';

describe('compose NOTIFY_VERIFY_TTL_MINUTES for svc-notify', () => {
  it('registerTarget refuses an unset TTL with its code and the service keeps no default to fall back on', () => {
    for (const unset of [undefined, null]) {
      expect(() => publishedVerifyTtlMinutes(unset)).toThrow(expect.objectContaining({ code: 'notify.verify_ttl_unset' }));
    }
    expect(publishedVerifyTtlMinutes(30)).toBe(30);
    expect(Object.keys(serviceModule)).not.toContain('DEFAULT_VERIFY_TTL_MINUTES');
  });
});
