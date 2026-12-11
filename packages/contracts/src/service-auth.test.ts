import { describe, expect, it } from 'vitest';
import { serviceAuthHeadersForBody, verifyServiceHeaders, type ServiceRawBody } from './service-auth.js';

const SECRET = 'a'.repeat(32);









describe('service credentials — a body that was announced but never read', () => {
  const UNREAD: ServiceRawBody = { retained: false, unread: true };

  it('refuses an authentic v2 signature in BOTH modes (it may be the empty digest, replayed)', () => {
    const emptySig = serviceAuthHeadersForBody('svc-edge', SECRET, '');
    for (const mode of ['accept-both', 'require'] as const) {
      expect(verifyServiceHeaders(emptySig, SECRET, { rawBody: UNREAD, mode })).toEqual({
        service: null,
        rejected: 'body-unavailable',
        scheme: null,
      });
    }
  });
});


