import { describe, expect, it } from 'vitest';
import { serviceAuthHeadersForBody, verifyServiceHeaders, type ServiceRawBody } from './service-auth.js';

const SECRET = 'a'.repeat(32);

// ── L2-6: the body is in the signature ───────────────────────────────────────
//
// The hole this closes, quoting the header comment it replaces: the signature
// covered `service` and a timestamp, so "within the 300-second skew window, a
// captured signature is replayable against any body and any procedure on that
// service". svc-ledger's `/trpc/post` and svc-matching's order writes are S2S
// surfaces, so that was a replayable money instruction.

// ── The canonical string ─────────────────────────────────────────────────────

// ── Migration: accept-both, then require ─────────────────────────────────────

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
