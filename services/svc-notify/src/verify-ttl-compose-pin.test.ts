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
